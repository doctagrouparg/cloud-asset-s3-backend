import { expect, test, vi } from "vitest";
import type { Db } from "../src/lib/create-client.js";
import { ana, createUser, eva, openBrowser, password, passwordHash, startApi } from "./api.js";
import { runSql } from "./database.js";

vi.setConfig({ testTimeout: 30_000 });

const ip = "203.0.113.7";
const from = { "X-Forwarded-For": ip };

const recordsOf = (db: Db) =>
  db.orm.public.AuditLog.orderBy((record) => record.createdAt.asc()).all();

// From now on, the database rejects the records of that action.
const breakRecord = (ownerUrl: string, action: string) =>
  runSql(ownerUrl, `ALTER TABLE "AuditLog" ADD CHECK ("action" <> '${action}') NOT VALID`);

test("signing in and out leaves two records of the same user", async () => {
  const { db, url } = await startApi();
  const { id } = await createUser(db);
  const browser = openBrowser(url);

  const opened = await browser.logIn(undefined, from);
  await browser.getSession(from);
  const closed = await browser.logOut(from);

  const who = { actorType: "USER", actorId: id, actorName: ana.email, ip, resourceId: id };
  const rest = { id: expect.any(String), createdAt: expect.any(Date), projectId: null };
  expect(opened.requestId).not.toBe(closed.requestId);
  expect(await recordsOf(db)).toEqual([
    { ...who, ...rest, action: "user.logged_in", changes: null, requestId: opened.requestId },
    { ...who, ...rest, action: "user.logged_out", changes: null, requestId: closed.requestId },
  ]);
});

test("a failed attempt says who has that email, and nothing if nobody does", async () => {
  const { db, url } = await startApi();
  const { id } = await createUser(db);
  const disabled = await createUser(db, eva);
  await db.orm.public.User.where({ id: disabled.id }).updateAndCount({ enabled: false });
  const logIn = (email: string, password: string) =>
    openBrowser(url).logIn({ email, password }, from);

  const answers = [
    await logIn(ana.email, "otra-clave-larga"),
    await logIn(eva.email, password),
    await logIn("nadie@ejemplo.test", password),
  ];

  expect(answers.map(({ status }) => status)).toEqual([401, 401, 401]);
  const failed = { actorType: "USER", ip, action: "user.login_failed", projectId: null };
  expect(await recordsOf(db)).toMatchObject(
    [
      { actorId: id, actorName: ana.email, resourceId: id },
      { actorId: disabled.id, actorName: eva.email, resourceId: disabled.id },
      { actorId: null, actorName: null, resourceId: null },
    ].map((who, index) => ({ ...failed, ...who, requestId: answers[index]?.requestId })),
  );
});

test("the records have no password, no token and no email that nobody has", async () => {
  const { db, url } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  const wrong = { email: "nadie@ejemplo.test", password: "otra-clave-larga" };

  await browser.logIn(wrong);
  await browser.logIn({ ...wrong, email: ana.email });
  await browser.logIn();
  const secrets = [browser.token(), browser.csrfToken()];
  const [session] = await db.orm.public.Session.all();
  await browser.logOut();

  const records = await recordsOf(db);
  expect(records).toHaveLength(4);
  secrets.push(session?.tokenHash, password, passwordHash, wrong.password, wrong.email);
  for (const secret of secrets) {
    expect(secret).toEqual(expect.any(String));
    expect(JSON.stringify(records)).not.toContain(secret);
  }
});

test("closing the same session twice at once leaves one record", async () => {
  const { db, url, ownerUrl } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();
  const waiting = `SELECT 1 FROM pg_locks JOIN pg_database ON pg_database.oid = database
    WHERE datname = current_database() AND NOT granted`;

  const { closed } = await db.transaction(async (tx) => {
    const lock = tx.raw.sql`LOCK TABLE "Session" IN SHARE ROW EXCLUSIVE MODE`;
    await tx.execute(lock.affectedCount().build());
    const closed = Promise.all([browser.copy().logOut(), browser.copy().logOut()]);
    // Both have already found the session, and are about to delete it.
    const areWaiting = async () => expect(await runSql(ownerUrl, waiting)).toHaveLength(2);
    await vi.waitFor(areWaiting, { timeout: 10_000 });
    return { closed };
  });

  expect((await closed).map(({ status }) => status)).toEqual([200, 200]);
  const actions = (await recordsOf(db)).map(({ action }) => action);
  expect(actions).toEqual(["user.logged_in", "user.logged_out"]);
});

test("without its record, nobody signs in or out", async () => {
  const { db, url, ownerUrl } = await startApi();
  const { id } = await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();

  await breakRecord(ownerUrl, "user.logged_out");
  expect(await browser.logOut()).toMatchObject({ status: 500, setCookie: undefined });
  expect(await browser.getSession()).toMatchObject({ status: 200 });

  await db.orm.public.User.where({ id }).updateAndCount({ lastLoginAt: null });
  await breakRecord(ownerUrl, "user.logged_in");
  const other = await openBrowser(url).logIn();
  expect(other).toMatchObject({ status: 500, setCookie: undefined });
  expect(await db.orm.public.Session.all()).toHaveLength(1);
  expect((await db.orm.public.User.where({ id }).first())?.lastLoginAt).toBeNull();
});

test("a sign in or out that fails at the end leaves no record", async () => {
  const { db, url, ownerUrl } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();
  const before = await recordsOf(db);
  // It fails when the transaction is confirmed, after everything was written.
  await runSql(
    ownerUrl,
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'Broken'; END $$;
    CREATE CONSTRAINT TRIGGER fail AFTER INSERT OR DELETE ON "Session"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fail()`,
  );

  expect(await browser.logOut()).toMatchObject({ status: 500 });
  expect(await openBrowser(url).logIn()).toMatchObject({ status: 500 });

  expect(before).toHaveLength(1);
  expect(await recordsOf(db)).toEqual(before);
});

test("an attempt whose record cannot be saved is counted all the same", async () => {
  const { db, url, ownerUrl } = await startApi();
  await createUser(db);
  await breakRecord(ownerUrl, "user.login_failed");
  const logIn = () => openBrowser(url).logIn({ email: ana.email, password: "otra-clave-larga" });

  for (let attempt = 0; attempt < 5; attempt++)
    expect(await logIn()).toMatchObject({ status: 500 });

  expect(await logIn()).toMatchObject({ status: 429 });
});
