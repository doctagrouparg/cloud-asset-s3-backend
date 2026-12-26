import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { Db } from "../src/lib/create-client.js";
import type { Role } from "../src/modules/users/roles.js";
import {
  ana,
  createUser,
  createUserWithMfa,
  eva,
  openBrowser,
  password,
  signIn,
  startApi,
} from "./api.js";
import { runSql, together } from "./database.js";

vi.setConfig({ testTimeout: 30_000 });

const done = { status: 200, body: { data: null, meta: {} } };
const errorOf = (status: number, code: string) => ({ status, body: { error: { code } } });
const setupRequired = errorOf(403, "MFA_SETUP_REQUIRED");
const conflict = errorOf(409, "CONFLICT");
const startAgain = errorOf(401, "UNAUTHORIZED");
const invalid = (field: string, message: string) => ({
  status: 400,
  body: { error: { details: [{ field, message }] } },
});
const wrongCode = invalid("code", "El código no es correcto, o ya se usó");
const wrongPassword = invalid("currentPassword", "No es tu contraseña actual");

const admin = { email: "admin@ejemplo.test", name: "Admin", role: "SUPER_ADMIN" } as const;

const mfaOf = (db: Db, userId: string) => db.orm.public.UserMfa.where({ userId }).first();
// What was done with the second factor, once everybody has theirs.
const recordsOf = async (db: Db) => {
  const records = await db.orm.public.AuditLog.orderBy((it) => it.createdAt.asc()).all();
  return records
    .filter(({ action }) => /mfa_(dis|reset)/.test(action))
    .map(({ action, actorId, resourceId }) => ({ action, actorId, resourceId }));
};
const setRole = (db: Db, id: string, role: Role) =>
  db.orm.public.User.where({ id }).updateAndCount({ role });

// The API with Ana, a VIEWER who turned on her second factor and is in, and with a SUPER_ADMIN.
async function start() {
  const api = await startApi();
  const person = await createUserWithMfa(api);
  api.wait({ minutes: 10 });
  const enter = async () => {
    const browser = await person.open();
    expect(await browser.verifyMfa(person.code())).toMatchObject({ status: 200 });
    api.wait({ minutes: 1 });
    return browser;
  };
  const browser = await enter();
  const { id: adminId } = await createUser(api.db, admin);
  const reset = async (id: string) =>
    (await signIn(api, admin.email)).send("DELETE", `/users/${id}/mfa`);
  return { ...api, ...person, enter, browser, adminId, reset };
}

test.each(["SUPER_ADMIN", "ADMIN"] as const)(
  "without a second factor, a %s can only turn it on or sign out",
  async (role) => {
    const { db, url, codeOf } = await startApi();
    const { id } = await createUser(db, { ...ana, role });
    const browser = openBrowser(url);

    const { status, body } = await browser.logIn();

    const pending = { user: { id }, mfa: { enabled: false, required: true } };
    expect({ status, data: body.data }).toMatchObject({ status: 200, data: pending });
    expect((await browser.getSession()).body.data).toEqual(body.data);
    // Also what everybody can do with their own account, and what does not exist.
    const newPassword = "otra-clave-larga";
    const { copy, send, changePassword, disableMfa } = browser;
    expect(await changePassword({ currentPassword: password, newPassword })).toMatchObject(
      setupRequired,
    );
    expect(await disableMfa("123456")).toMatchObject(setupRequired);
    for (const path of ["/audit-logs", "/auth/sessions", `/users/${randomUUID()}/sessions`]) {
      expect(await send("GET", path), path).toMatchObject(setupRequired);
    }
    const other = copy();

    const secret = `${(await browser.setUpMfa()).body.data?.secret}`;
    expect(await send("GET", "/audit-logs")).toMatchObject(setupRequired);
    expect(await browser.confirmMfa(codeOf(secret))).toMatchObject({ status: 200 });

    // With the same session, and in every browser.
    expect((await other.getSession()).body.data?.mfa).toEqual({ enabled: true, required: true });
    expect(await other.send("GET", "/audit-logs")).toMatchObject({ status: 200 });
    expect(await browser.logOut()).toMatchObject(done);
  },
);

test("whoever does not turn it on can sign out", async () => {
  const { db, url } = await startApi();
  await createUser(db, admin);
  const browser = openBrowser(url);
  await browser.logIn({ email: admin.email, password });

  expect(await browser.logOut()).toMatchObject(done);
  expect(await browser.getSession()).toMatchObject(startAgain);
});

test("a VIEWER does not need it, and does from the next request if their role changes", async () => {
  const { db, url } = await startApi();
  const { id } = await createUser(db);
  const browser = openBrowser(url);
  const { body } = await browser.logIn();
  const listSessions = () => browser.send("GET", "/auth/sessions");

  expect(body.data?.mfa).toEqual({ enabled: false, required: false });
  expect(await listSessions()).toMatchObject({ status: 200 });

  await setRole(db, id, "ADMIN");
  expect(await listSessions()).toMatchObject(setupRequired);
  expect((await browser.getSession()).body.data?.mfa).toEqual({ enabled: false, required: true });

  await setRole(db, id, "VIEWER");
  expect(await listSessions()).toMatchObject({ status: 200 });
});

test("signing in with the code says that it is on", async () => {
  const { wait, code, open } = await start();
  wait({ minutes: 1 });

  const { body } = await (await open()).verifyMfa(code());

  expect(body.data?.mfa).toEqual({ enabled: true, required: false });
});

test.each(["of the application", "to recover"])(
  "a VIEWER turns it off with their password and a code %s, and is not asked for it any more",
  async (kind) => {
    const { db, url, id, browser, code, recoveryCodes } = await start();

    const answer = await browser.disableMfa(
      kind === "to recover" ? `${recoveryCodes[0]}`.toLowerCase() : code(),
    );

    expect(answer).toMatchObject(done);
    expect(await mfaOf(db, id)).toBeNull();
    const off = { status: 200, body: { data: { mfa: { enabled: false, required: false } } } };
    expect(await browser.getSession()).toMatchObject(off);
    expect(await openBrowser(url).logIn()).toMatchObject(off);
    expect(await recordsOf(db)).toEqual([
      { action: "user.mfa_disabled", actorId: id, resourceId: id },
    ]);
  },
);

test.each(["SUPER_ADMIN", "ADMIN"] as const)("a %s cannot turn it off", async (role) => {
  const { db, id, browser, code } = await start();
  await setRole(db, id, role);
  const before = await mfaOf(db, id);

  expect(await browser.disableMfa(code())).toMatchObject(conflict);

  expect(await mfaOf(db, id)).toEqual(before);
});

test("whoever does not have it on has nothing to turn off", async () => {
  const { url, browser, code } = await start();
  await browser.disableMfa(code());
  // Not even if they started to turn it on again.
  await browser.setUpMfa();

  expect(await browser.disableMfa("123456")).toMatchObject(conflict);
  expect(await openBrowser(url).logIn()).toMatchObject({ status: 200 });
});

test("without the right password and a right code, it stays on", async () => {
  const { db, id, enter, browser, code } = await start();
  const before = await mfaOf(db, id);
  const send = (body: object) => browser.send("POST", "/auth/mfa/disable", body);
  const missing = (field: string) => ({ status: 400, body: { error: { details: [{ field }] } } });

  expect(await send({ currentPassword: password })).toMatchObject(missing("code"));
  expect(await send({ code: code() })).toMatchObject(missing("currentPassword"));
  expect(await browser.disableMfa(code(), "no-es-mi-clave")).toMatchObject(wrongPassword);
  expect(await browser.disableMfa("000000")).toMatchObject(wrongCode);
  expect(await mfaOf(db, id)).toEqual(before);

  // The one that was just used to sign in.
  const used = code();
  await enter();
  expect(await browser.disableMfa(used)).toMatchObject(wrongCode);
  expect(await mfaOf(db, id)).toMatchObject({ enabledAt: before?.enabledAt });
  const failed = { action: "user.mfa_disable_failed", actorId: id, resourceId: id };
  expect(await recordsOf(db)).toEqual([failed, failed, failed]);
});

test("the wrong ones count as attempts to sign in", async () => {
  const { browser, open, code } = await start();
  const limited = { status: 429, retryAfter: "900" };
  const inside = await open();

  for (let attempt = 0; attempt < 5; attempt++) {
    expect(await browser.disableMfa("000000")).toMatchObject(wrongCode);
  }
  expect(await browser.disableMfa(code())).toMatchObject(limited);
  expect(await inside.verifyMfa(code())).toMatchObject(limited);

  for (let attempt = 0; attempt < 5; attempt++) {
    expect(await browser.disableMfa(code(), "no-es-mi-clave")).toMatchObject(wrongPassword);
  }
  expect(await browser.disableMfa(code())).toMatchObject(limited);
  expect(await browser.getSession()).toMatchObject({ status: 200 });
});

test("a SUPER_ADMIN resets the one of another person, who is out and has to turn it on again", async () => {
  const api = await start();
  const { db, url, id, adminId, enter, browser, reset } = api;
  await setRole(db, id, "ADMIN");
  const other = await enter();
  const third = await createUserWithMfa(api, eva);
  const inside = await signIn(api, admin.email);

  expect(await reset(id)).toMatchObject(done);

  for (const it of [browser, other]) expect(await it.getSession()).toMatchObject(startAgain);
  const again = openBrowser(url);
  const pending = { enabled: false, required: true };
  expect((await again.logIn()).body.data?.mfa).toEqual(pending);
  expect(await again.setUpMfa()).toMatchObject({ status: 200 });
  // The rest go on as they were.
  expect(await mfaOf(db, third.id)).toMatchObject({ enabledAt: expect.any(Date) });
  expect(await inside.getSession()).toMatchObject({ status: 200 });
  expect(await recordsOf(db)).toEqual([
    { action: "user.mfa_reset", actorId: adminId, resourceId: id },
  ]);
});

test("without anything to reset, nothing changes", async () => {
  const { db, reset, ...api } = await start();
  const { id } = await createUser(db, eva);
  const browser = await signIn({ db, ...api }, eva.email);
  // Without confirming it, it is not on.
  await browser.setUpMfa();

  expect(await reset(id)).toMatchObject(done);
  expect(await reset(randomUUID())).toMatchObject(errorOf(404, "NOT_FOUND"));
  expect(await reset("1")).toMatchObject(errorOf(400, "VALIDATION_ERROR"));

  expect(await browser.getSession()).toMatchObject({ status: 200 });
  expect(await recordsOf(db)).toEqual([]);
});

test.each(["ADMIN", "VIEWER"] as const)("a %s cannot reset the one of anybody", async (role) => {
  const api = await start();
  const { id, db } = api;
  const other = await createUser(db, { ...eva, role });
  const { send } = await signIn(api, eva.email);

  for (const userId of [id, other.id]) {
    expect(await send("DELETE", `/users/${userId}/mfa`)).toMatchObject(errorOf(403, "FORBIDDEN"));
  }

  expect(await mfaOf(db, id)).toMatchObject({ enabledAt: expect.any(Date) });
});

test("nobody resets their own, which would be turning it off without a code", async () => {
  const { db, adminId, reset } = await start();

  expect(await reset(adminId)).toMatchObject(conflict);

  expect(await mfaOf(db, adminId)).toMatchObject({ enabledAt: expect.any(Date) });
});

test("whoever was writing the code when it was reset has to start again", async () => {
  const { url, id, open, code, reset } = await start();
  const browser = await open();

  await reset(id);

  expect(await browser.verifyMfa(code())).toMatchObject(startAgain);
  expect(await openBrowser(url).logIn()).toMatchObject({ status: 200 });
});

test.each(["before", "after"])(
  "whoever signs in with a code just %s it is reset does not stay in",
  async (when) => {
    const { db, ownerUrl, adminId, id, open, code, ...api } = await start();
    const browser = await open();
    const { send } = await signIn({ db, ownerUrl, ...api }, admin.email);
    const requests = [() => browser.verifyMfa(code()), () => send("DELETE", `/users/${id}/mfa`)];

    await together(ownerUrl, "UserMfa", when === "before" ? requests : requests.reverse());

    expect(await browser.getSession()).toMatchObject(startAgain);
    expect(await mfaOf(db, id)).toBeNull();
    const sessions = await db.orm.public.Session.all();
    expect(sessions.map(({ userId }) => userId)).toEqual([adminId]);
  },
);

test("turning it off twice at once leaves one record", async () => {
  const { db, ownerUrl, browser, code, recoveryCodes } = await start();
  const other = browser.copy();

  const answers = await together(ownerUrl, "UserMfa", [
    () => browser.disableMfa(code()),
    () => other.disableMfa(`${recoveryCodes[0]}`),
  ]);

  expect(answers).toMatchObject([done, wrongCode]);
  const actions = (await recordsOf(db)).map(({ action }) => action);
  expect(actions).toEqual(["user.mfa_disabled", "user.mfa_disable_failed"]);
});

test("without its record, it is neither turned off nor reset", async () => {
  const { db, ownerUrl, id, browser, code, reset } = await start();
  const before = await mfaOf(db, id);
  await runSql(
    ownerUrl,
    `ALTER TABLE "AuditLog" ADD CHECK ("action" NOT IN ('user.mfa_disabled', 'user.mfa_reset'))`,
  );

  expect(await browser.disableMfa(code())).toMatchObject({ status: 500 });
  expect(await reset(id)).toMatchObject({ status: 500 });

  expect(await mfaOf(db, id)).toEqual(before);
  expect(await browser.getSession()).toMatchObject({ status: 200 });
});

test("what fails at the end leaves no record", async () => {
  const { db, ownerUrl, id, browser, code, reset } = await start();
  const before = await mfaOf(db, id);
  // It fails when the transaction is confirmed, after everything was written.
  await runSql(
    ownerUrl,
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'Broken'; END $$;
    CREATE CONSTRAINT TRIGGER fail AFTER DELETE ON "UserMfa"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fail()`,
  );

  expect(await browser.disableMfa(code())).toMatchObject({ status: 500 });
  expect(await reset(id)).toMatchObject({ status: 500 });

  expect(await mfaOf(db, id)).toEqual(before);
  expect(await recordsOf(db)).toEqual([]);
});
