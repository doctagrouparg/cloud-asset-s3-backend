import { expect, test, vi } from "vitest";
import type { Db } from "../src/lib/create-client.js";
import { ana, createUser, eva, openBrowser, password, passwordHash, startApi } from "./api.js";
import { runSql, together } from "./database.js";

vi.setConfig({ testTimeout: 30_000 });

const newPassword = "otra-clave-larga";
const change = { currentPassword: password, newPassword };
const wrong = { ...change, currentPassword: "no-es-mi-clave" };

const statusOf = ({ status }: { status: number }) => status;

// Whether that person can sign in with it.
const canLogIn = async (url: string, password: string, email: string = ana.email) =>
  (await openBrowser(url).logIn({ email, password })).status === 200;

const sessionsOf = (db: Db) => db.orm.public.Session.all();

const recordsOf = (db: Db) =>
  db.orm.public.AuditLog.orderBy((record) => record.createdAt.asc()).all();

// The API with a person already in.
async function start() {
  const api = await startApi();
  const { id } = await createUser(api.db);
  const browser = openBrowser(api.url);
  await browser.logIn();
  return { ...api, id, browser };
}

test("the new password works, the old one does not, and every session is closed", async () => {
  const { url, browser } = await start();
  const others = [openBrowser(url), openBrowser(url)];
  for (const other of others) await other.logIn();
  const copy = browser.copy();

  const { status, body, setCookie } = await browser.changePassword(change);

  expect({ status, body }).toEqual({ status: 200, body: { data: null, meta: {} } });
  expect(setCookie).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  for (const it of [copy, ...others]) expect(await it.getSession()).toMatchObject({ status: 401 });
  expect(await canLogIn(url, password)).toBe(false);
  expect(await canLogIn(url, newPassword)).toBe(true);
});

test("with a wrong current password nothing changes, and the sessions go on", async () => {
  const { url, browser } = await start();

  expect(await browser.changePassword(wrong)).toMatchObject({
    status: 400,
    setCookie: undefined,
    body: {
      error: { details: [{ field: "currentPassword", message: "No es tu contraseña actual" }] },
    },
  });

  expect(await browser.getSession()).toMatchObject({ status: 200 });
  expect(await canLogIn(url, password)).toBe(true);
  expect(await canLogIn(url, newPassword)).toBe(false);
});

test.each([
  ["it is short", "once-letras", "La contraseña tiene que tener 12 caracteres como mínimo"],
  ["it is common", "password1234", "La contraseña es una de las más comunes: elegí otra"],
  ["it is the same", password, "La contraseña nueva tiene que ser distinta de la actual"],
])(
  "says why the new one is not valid when %s, and nothing changes",
  async (_why, value, message) => {
    const { url, browser } = await start();

    const answer = await browser.changePassword({ ...change, newPassword: value });

    expect(answer).toMatchObject({ status: 400, setCookie: undefined });
    expect(answer.body.error?.details).toEqual([{ field: "newPassword", message }]);
    expect(await browser.getSession()).toMatchObject({ status: 200 });
    expect(await canLogIn(url, password)).toBe(true);
  },
);

test("a new one of 12 characters is enough", async () => {
  const { url, browser } = await start();
  const shortest = "doce-letras!";
  expect(shortest).toHaveLength(12);

  expect(await browser.changePassword({ ...change, newPassword: shortest })).toMatchObject({
    status: 200,
  });
  expect(await canLogIn(url, shortest)).toBe(true);
});

test("without the CSRF token nothing changes", async () => {
  const { url, browser } = await start();

  const rejected = await browser.changePassword(change, { "X-CSRF-Token": undefined });

  expect(rejected).toMatchObject({ status: 403 });
  expect(await canLogIn(url, password)).toBe(true);
});

test("it is always the one of whoever asks for it, even with the ID of another person", async () => {
  const { db, url, browser } = await start();
  const { id, email } = await createUser(db, eva);
  const other = openBrowser(url);
  await other.logIn({ email, password });

  const ids = { id, userId: id, email, user: { id } };
  expect(await browser.changePassword({ ...change, ...ids })).toMatchObject({ status: 200 });

  expect(await canLogIn(url, password, email)).toBe(true);
  expect(await other.getSession()).toMatchObject({ status: 200 });
  expect(await canLogIn(url, newPassword)).toBe(true);
});

test("the wrong ones count as attempts to sign in", async () => {
  const { url, browser } = await start();

  for (let attempt = 0; attempt < 5; attempt++) {
    expect(await browser.changePassword(wrong)).toMatchObject({ status: 400 });
  }

  const limited = { status: 429, retryAfter: "900" };
  expect(await browser.changePassword(change)).toMatchObject(limited);
  expect(await openBrowser(url).logIn()).toMatchObject(limited);
  expect(await browser.getSession()).toMatchObject({ status: 200 });
});

test("whoever was signing in with the old password at that moment does not get in", async () => {
  const { db, url, ownerUrl, browser } = await start();

  const answers = await together(ownerUrl, "User", [
    () => browser.changePassword(change),
    () => openBrowser(url).logIn(),
  ]);

  expect(answers.map(statusOf)).toEqual([200, 401]);
  expect(await sessionsOf(db)).toEqual([]);
});

test("of two changes at once, only the first one counts", async () => {
  const { url, ownerUrl, browser } = await start();
  const other = browser.copy();

  const answers = await together(ownerUrl, "User", [
    () => browser.changePassword(change),
    () => other.changePassword({ ...change, newPassword: "la-de-otra-persona" }),
  ]);

  expect(answers.map(statusOf)).toEqual([200, 400]);
  expect(await canLogIn(url, newPassword)).toBe(true);
});

test("the audit log says that it changed, and has neither password nor their hashes", async () => {
  const { db, id, browser } = await start();

  const failed = await browser.changePassword(wrong);
  const changed = await browser.changePassword(change);

  const who = {
    actorType: "USER",
    actorId: id,
    actorName: ana.email,
    resourceId: id,
    changes: null,
  };
  const records = await recordsOf(db);
  expect(records.slice(1)).toMatchObject([
    { ...who, action: "user.password_change_failed", requestId: failed.requestId },
    { ...who, action: "user.password_changed", requestId: changed.requestId },
  ]);
  const user = await db.orm.public.User.where({ id }).first();
  expect(user?.passwordHash).not.toBe(passwordHash);
  const secrets = [password, newPassword, wrong.currentPassword, passwordHash, user?.passwordHash];
  for (const secret of secrets) expect(JSON.stringify(records)).not.toContain(`${secret}`);
});

test("without its record, nothing changes", async () => {
  const { url, ownerUrl, browser } = await start();
  await runSql(ownerUrl, `ALTER TABLE "AuditLog" ADD CHECK ("action" <> 'user.password_changed')`);

  expect(await browser.changePassword(change)).toMatchObject({ status: 500, setCookie: undefined });

  expect(await browser.getSession()).toMatchObject({ status: 200 });
  expect(await canLogIn(url, password)).toBe(true);
});
