import { expect, test, vi } from "vitest";
import type { Db } from "../src/lib/create-client.js";
import {
  ana,
  cookieName,
  createUser,
  eva,
  mfaCookieName,
  openBrowser,
  password,
  startApi,
} from "./api.js";
import { runSql, together } from "./database.js";

vi.setConfig({ testTimeout: 30_000 });

const signedIn = { status: 200, body: { data: { csrfToken: expect.any(String) } } };
const askedForCode = { status: 200, body: { data: { mfaRequired: true } } };
const wrongCode = { status: 401, body: { error: { code: "INVALID_CODE" } } };
const startAgain = { status: 401, body: { error: { code: "UNAUTHORIZED" } } };
const limited = (minutes = 15) => ({ status: 429, retryAfter: `${minutes * 60}` });

const statusOf = ({ status }: { status: number }) => status;
const sessionsOf = (db: Db) => db.orm.public.Session.all();
const mfaOf = (db: Db, userId: string) => db.orm.public.UserMfa.where({ userId }).first();
const recordsOf = (db: Db) =>
  db.orm.public.AuditLog.orderBy((record) => record.createdAt.asc()).all();

// The API with a person who turned on their second factor, some time ago.
async function start() {
  const api = await startApi();

  const register = async ({ email, ...user }: typeof ana | typeof eva = ana) => {
    const { id } = await createUser(api.db, { email, ...user });
    const browser = openBrowser(api.url);
    await browser.logIn({ email, password });
    const secret = `${(await browser.setUpMfa()).body.data?.secret}`;
    const { body } = await browser.confirmMfa(api.codeOf(secret));
    await browser.logOut();

    // A browser where that person already wrote the password.
    const open = async () => {
      const browser = openBrowser(api.url);
      expect(await browser.logIn({ email, password })).toMatchObject(askedForCode);
      return browser;
    };
    const code = (seconds?: number) => api.codeOf(secret, seconds);
    return { id, open, code, recoveryCodes: body.data?.recoveryCodes ?? [] };
  };

  const person = await register();
  api.wait({ minutes: 10 });
  return { ...api, ...person, register };
}

test("the password asks for the code, and only the code opens the session", async () => {
  const { db, url, now, id, code } = await start();
  const before = await db.orm.public.User.where({ id }).first();
  const browser = openBrowser(url);

  const { status, body, setCookie } = await browser.logIn();

  expect({ status, body }).toEqual({
    status: 200,
    body: { data: { mfaRequired: true }, meta: {} },
  });
  expect(setCookie?.split("; ")).toEqual([
    `${mfaCookieName}=${browser.cookie(mfaCookieName)}`,
    "Max-Age=300",
    "Path=/",
    expect.stringMatching(/^Expires=/),
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ]);
  expect(browser.token()).toBeUndefined();
  expect(await sessionsOf(db)).toEqual([]);
  expect(await db.orm.public.User.where({ id }).first()).toEqual(before);

  const verified = await browser.verifyMfa(code());

  const session = { user: { id, ...ana }, csrfToken: expect.stringMatching(/^[\w-]{43}$/) };
  expect(verified).toMatchObject({ status: 200, body: { data: session } });
  expect((await browser.getSession()).body).toEqual(verified.body);
  expect(browser.cookie(mfaCookieName)).toBeUndefined();
  expect(await sessionsOf(db)).toHaveLength(1);
  expect((await db.orm.public.User.where({ id }).first())?.lastLoginAt).toEqual(now());
});

test("between the password and the code, no other route works", async () => {
  const { url, open } = await start();
  const browser = await open();
  const step = browser.cookie(mfaCookieName);
  // Nor by saying that it is a session.
  const pretending = openBrowser(url, `${cookieName}=${step}`);

  for (const it of [browser, pretending]) {
    expect(await it.getSession()).toMatchObject(startAgain);
    expect(await it.send("GET", "/audit-logs")).toMatchObject(startAgain);
  }
  expect(await browser.changePassword({})).toMatchObject(startAgain);
  expect(await browser.setUpMfa()).toMatchObject(startAgain);
  expect(await browser.confirmMfa("123456")).toMatchObject(startAgain);
});

test("each time it is another session, and the one that the browser had is closed", async () => {
  const { db, wait, open, code } = await start();
  const browser = await open();
  await browser.verifyMfa(code());
  const first = browser.copy();
  wait({ minutes: 1 });

  expect(await browser.logIn()).toMatchObject(askedForCode);
  // Whoever does not have the code does not close it.
  expect(await browser.getSession()).toMatchObject(signedIn);
  expect(await browser.verifyMfa(code())).toMatchObject(signedIn);

  expect(browser.token()).not.toBe(first.token());
  expect(await first.getSession()).toMatchObject(startAgain);
  expect(await sessionsOf(db)).toHaveLength(1);
});

test("a code that was used does not work again, and neither do the ones before", async () => {
  const { open, code } = await start();
  expect(await (await open()).verifyMfa(code())).toMatchObject(signedIn);

  const browser = await open();
  expect(await browser.verifyMfa(code())).toMatchObject(wrongCode);
  expect(await browser.verifyMfa(code(-30))).toMatchObject(wrongCode);
  expect(await browser.verifyMfa(code(30))).toMatchObject(signedIn);
});

test("the code that turned it on does not work to sign in", async () => {
  const { register, wait } = await start();
  const { open, code } = await register(eva);

  expect(await (await open()).verifyMfa(code())).toMatchObject(wrongCode);
  wait({ minutes: 1 });
  expect(await (await open()).verifyMfa(code())).toMatchObject(signedIn);
});

test.each([
  ["accepts", signedIn, -30],
  ["accepts", signedIn, 30],
  ["does not accept", wrongCode, -60],
  ["does not accept", wrongCode, 60],
])("%s the code of a phone with its clock wrong", async (_what, answer, seconds) => {
  const { open, code } = await start();

  expect(await (await open()).verifyMfa(code(seconds))).toMatchObject(answer);
});

test("each recovery code works once, however it is written", async () => {
  const { db, id, open, recoveryCodes } = await start();
  const [first = "", second = "", third = ""] = recoveryCodes;

  for (const code of [
    first,
    second.toLowerCase().replaceAll("-", " "),
    third.replaceAll("-", ""),
  ]) {
    expect(await (await open()).verifyMfa(code)).toMatchObject(signedIn);
  }

  for (const code of [first, second, third]) {
    expect(await (await open()).verifyMfa(code)).toMatchObject(wrongCode);
  }
  expect((await mfaOf(db, id))?.recoveryCodeHashes).toHaveLength(7);
});

test("a recovery code does not change which codes of the application work", async () => {
  const { open, code, recoveryCodes } = await start();

  expect(await (await open()).verifyMfa(`${recoveryCodes[0]}`)).toMatchObject(signedIn);
  expect(await (await open()).verifyMfa(code())).toMatchObject(signedIn);
});

test("after 5 wrong codes the right one has to wait, even writing the password again", async () => {
  const { wait, open, code, recoveryCodes } = await start();
  for (let attempt = 1; attempt <= 5; attempt++) {
    const answer = await (await open()).verifyMfa("000000");
    expect(answer, `attempt ${attempt}`).toMatchObject(wrongCode);
  }

  const browser = await open();
  expect(await browser.verifyMfa(code())).toMatchObject(limited());
  expect(await browser.verifyMfa(`${recoveryCodes[0]}`)).toMatchObject(limited());
  expect(browser.token()).toBeUndefined();
  wait({ minutes: 15 });
  expect(await (await open()).verifyMfa(code())).toMatchObject(signedIn);
});

test("a right code puts their counter back to zero", async () => {
  const { wait, open, code } = await start();
  const fail = async (times: number) => {
    const browser = await open();
    for (let attempt = 0; attempt < times; attempt++) {
      expect(await browser.verifyMfa("000000")).toMatchObject(wrongCode);
    }
    return browser;
  };

  expect(await (await fail(4)).verifyMfa(code())).toMatchObject(signedIn);
  wait({ minutes: 1 });
  expect(await (await fail(4)).verifyMfa(code())).toMatchObject(signedIn);
});

test("the wrong codes also count for the address, and the ones that are not codes do not", async () => {
  const { url, open } = await start();
  const browser = await open();
  for (let attempt = 0; attempt < 6; attempt++) {
    expect(await browser.verifyMfa("12345")).toMatchObject({ status: 400 });
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    expect(await browser.verifyMfa("000000")).toMatchObject(wrongCode);
  }
  for (let attempt = 0; attempt < 15; attempt++) {
    const nobody = { email: `nadie${attempt}@ejemplo.test`, password };
    expect(await openBrowser(url).logIn(nobody)).toMatchObject({ status: 401 });
  }

  expect(await openBrowser(url).logIn()).toMatchObject(limited());
});

test.each(["", "12345", "1234567", "12345a", "ABCD-EFGH-IJKL", "ABCD-EFGH-IJKL-MNO1"])(
  "%j is not a code, and it says how one is",
  async (code) => {
    const { open } = await start();

    const { status, body } = await (await open()).verifyMfa(code);

    const message = "El código tiene 6 números, o 16 letras y números si es de recuperación";
    expect(status).toBe(400);
    expect(body.error?.details).toEqual([{ field: "code", message }]);
  },
);

test("5 minutes after the password, it has to start again", async () => {
  const { wait, open, code } = await start();
  const [inTime, late] = [await open(), await open()];

  wait({ minutes: 4 });
  expect(await inTime.verifyMfa(code())).toMatchObject(signedIn);
  wait({ minutes: 1 });
  expect(await late.verifyMfa(code())).toMatchObject(startAgain);
  expect(late.token()).toBeUndefined();
});

test("without the password there is no code to write, and nobody can invent that step", async () => {
  const { db, url, open, code, register } = await start();
  const other = await register(eva);
  const step = `${(await open()).cookie(mfaCookieName)}`;
  const [id, expiresAt, signature] = step.split(".");

  const invented = [
    undefined,
    "",
    "invented",
    `invented.${expiresAt}.${signature}`,
    `${id}.${expiresAt}`,
    `${id}.${expiresAt}.`,
    `${id}.${expiresAt}.${"A".repeat(43)}`,
    `${id}.${Number(expiresAt) + 1}.${signature}`,
    `${other.id}.${expiresAt}.${signature}`,
    `${crypto.randomUUID()}.${expiresAt}.${signature}`,
  ];
  for (const value of invented) {
    const browser = openBrowser(url, value === undefined ? value : `${mfaCookieName}=${value}`);
    expect(await browser.verifyMfa(code()), value).toMatchObject(startAgain);
  }

  expect(await sessionsOf(db)).toEqual([]);
  expect(await openBrowser(url, `${mfaCookieName}=${step}`).verifyMfa(code())).toMatchObject(
    signedIn,
  );
});

test("the code of another person does not work", async () => {
  const { wait, open, register } = await start();
  const other = await register(eva);
  wait({ minutes: 1 });

  for (const code of [other.code(), `${other.recoveryCodes[0]}`]) {
    expect(await (await open()).verifyMfa(code)).toMatchObject(wrongCode);
  }
  expect(await (await other.open()).verifyMfa(other.code())).toMatchObject(signedIn);
});

test.each(["of the application", "to recover"])(
  "of two requests at once with the same code %s, only one gets in",
  async (kind) => {
    const { db, ownerUrl, open, code, recoveryCodes } = await start();
    const same = kind === "to recover" ? `${recoveryCodes[0]}` : code();
    const [one, other] = [await open(), await open()];

    const answers = await together(ownerUrl, "UserMfa", [
      () => one.verifyMfa(same),
      () => other.verifyMfa(same),
    ]);

    expect(answers).toMatchObject([signedIn, wrongCode]);
    expect(await sessionsOf(db)).toHaveLength(1);
  },
);

test("if the password changes or the user is disabled in between, it has to start again", async () => {
  const { db, id, open, code } = await start();
  const inside = await open();
  await inside.verifyMfa(code());
  const [changed, disabled] = [await open(), await open()];

  await db.orm.public.User.where({ id }).updateAndCount({ enabled: false });
  expect(await disabled.verifyMfa(code(30))).toMatchObject(startAgain);

  await db.orm.public.User.where({ id }).updateAndCount({ enabled: true });
  const newPassword = "otra-clave-larga";
  expect(await inside.changePassword({ currentPassword: password, newPassword })).toMatchObject({
    status: 200,
  });
  expect(await changed.verifyMfa(code(30))).toMatchObject(startAgain);
  expect(await sessionsOf(db)).toEqual([]);
});

test("whoever was writing the code when the password changed does not get in", async () => {
  const { db, id, ownerUrl, wait, open, code } = await start();
  const inside = await open();
  await inside.verifyMfa(code());
  const browser = await open();
  wait({ minutes: 1 });
  const before = await mfaOf(db, id);

  const answers = await together(ownerUrl, "User", [
    () => inside.changePassword({ currentPassword: password, newPassword: "otra-clave-larga" }),
    () => browser.verifyMfa(code()),
  ]);

  expect(answers.map(statusOf)).toEqual([200, 401]);
  expect(answers[1]).toMatchObject(startAgain);
  expect(await sessionsOf(db)).toEqual([]);
  expect(await mfaOf(db, id)).toEqual(before);
});

test("if the session cannot be opened, the code still works", async () => {
  const { db, id, ownerUrl, open, code, recoveryCodes } = await start();
  const browser = await open();
  const before = [await mfaOf(db, id), await recordsOf(db)];
  await runSql(
    ownerUrl,
    `ALTER TABLE "AuditLog" ADD CONSTRAINT broken CHECK ("action" <> 'user.logged_in') NOT VALID`,
  );

  for (const it of [code(), `${recoveryCodes[0]}`]) {
    expect(await browser.verifyMfa(it)).toMatchObject({ status: 500, setCookie: undefined });
  }

  expect([await mfaOf(db, id), await recordsOf(db)]).toEqual(before);
  await runSql(ownerUrl, `ALTER TABLE "AuditLog" DROP CONSTRAINT broken`);
  expect(await browser.verifyMfa(code())).toMatchObject(signedIn);
});

test("until it is confirmed, the password is enough", async () => {
  const { db, url } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();
  await browser.setUpMfa();

  expect(await openBrowser(url).logIn()).toMatchObject(signedIn);
});

test("another site cannot send the code", async () => {
  const { open, code } = await start();
  const browser = await open();

  for (const Origin of [undefined, "https://otro-sitio.test"]) {
    expect(await browser.verifyMfa(code(), { Origin })).toMatchObject({ status: 403 });
  }
  expect(await browser.verifyMfa(code())).toMatchObject(signedIn);
});

test("the audit log says each thing that happened, without any code", async () => {
  const { db, id, open, code, recoveryCodes } = await start();
  const ip = "203.0.113.7";
  const from = { "X-Forwarded-For": ip };
  const before = (await recordsOf(db)).length;
  const [first, second] = [await open(), await open()];
  const recoveryCode = `${recoveryCodes[0]}`;

  const failed = await first.verifyMfa("000000", from);
  const verified = await first.verifyMfa(code(), from);
  const recovered = await second.verifyMfa(recoveryCode, from);

  const who = { actorType: "USER", actorId: id, actorName: ana.email, ip, resourceId: id };
  const records = (await recordsOf(db)).slice(before);
  expect(records).toMatchObject(
    [
      { action: "user.mfa_failed", requestId: failed.requestId },
      { action: "user.logged_in", requestId: verified.requestId },
      { action: "user.recovery_code_used", requestId: recovered.requestId },
      { action: "user.logged_in", requestId: recovered.requestId },
    ].map((record) => ({ ...who, ...record, projectId: null, changes: null })),
  );
  for (const secret of ["000000", code(), recoveryCode, recoveryCode.replaceAll("-", "")]) {
    expect(JSON.stringify(records.map(({ id, requestId, ...record }) => record))).not.toContain(
      secret,
    );
  }
});
