import { expect, test, vi } from "vitest";
import type { Db } from "../src/lib/create-client.js";
import { ana, createUser, eva, openBrowser, password, startApi } from "./api.js";
import { runSql, together } from "./database.js";

vi.setConfig({ testTimeout: 30_000 });

const statusOf = ({ status }: { status: number }) => status;

const mfaOf = (db: Db, userId: string) => db.orm.public.UserMfa.where({ userId }).first();

const recordsOf = async (db: Db) => {
  const records = await db.orm.public.AuditLog.all();
  return records.filter(({ action }) => action.startsWith("user.mfa"));
};

// The API with a person already in.
async function start(appEnv?: string) {
  const api = await startApi({ appEnv });
  const { id } = await createUser(api.db);
  const browser = openBrowser(api.url);
  await browser.logIn();

  const setUp = async (who = browser) => {
    const { status, body } = await who.setUpMfa();
    expect(status).toBe(200);
    return `${body.data?.secret}`;
  };
  return { ...api, id, browser, setUp };
}

test("starting gives the secret for the application, and it is not on yet", async () => {
  const { db, id, browser } = await start();

  const { status, body } = await browser.setUpMfa();

  const secret = `${body.data?.secret}`;
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  const name = "cloud-asset-s3%20(local)";
  const uri = `otpauth://totp/${name}:ana%40ejemplo.test?secret=${secret}&issuer=${name}`;
  expect({ status, data: body.data }).toEqual({ status: 200, data: { secret, uri } });
  expect(await mfaOf(db, id)).toMatchObject({ enabledAt: null, recoveryCodeHashes: [] });
  expect(await recordsOf(db)).toEqual([]);
});

test("in production, the name does not say the environment", async () => {
  const { browser } = await start("production");

  const { body } = await browser.setUpMfa();

  expect(body.data?.uri).toMatch(/&issuer=cloud-asset-s3$/);
});

test("the right code turns it on, and gives ten recovery codes", async () => {
  const { db, id, now, browser, setUp, codeOf } = await start();
  const secret = await setUp();

  const { status, body } = await browser.confirmMfa(codeOf(secret));

  const codes = body.data?.recoveryCodes ?? [];
  expect({ status, data: body.data }).toEqual({ status: 200, data: { recoveryCodes: codes } });
  expect(new Set(codes).size).toBe(10);
  for (const code of codes) expect(code).toMatch(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
  expect(await mfaOf(db, id)).toMatchObject({ enabledAt: now() });
});

test("the database has neither the secret nor the recovery codes", async () => {
  const { db, id, browser, setUp, codeOf } = await start();
  const secret = await setUp();
  const { body } = await browser.confirmMfa(codeOf(secret));

  const saved = await mfaOf(db, id);

  expect(saved?.recoveryCodeHashes).toHaveLength(10);
  const everything = JSON.stringify([saved, await db.orm.public.AuditLog.all()]);
  for (const hidden of [secret, ...(body.data?.recoveryCodes ?? [])]) {
    expect(everything).not.toContain(hidden);
    expect(everything).not.toContain(hidden.replaceAll("-", ""));
  }
});

test.each([
  ["the wrong password", { currentPassword: "no-es-mi-clave" }, "No es tu contraseña actual"],
  ["no password", {}, expect.any(String)],
])("with %s it does not start", async (_what, body, message) => {
  const { db, id, browser } = await start();

  const answer = await browser.send("POST", "/auth/mfa/setup", body);

  expect(answer.status).toBe(400);
  expect(answer.body.error?.details).toEqual([{ field: "currentPassword", message }]);
  expect(await mfaOf(db, id)).toBeNull();
  expect(await browser.getSession()).toMatchObject({ status: 200 });
});

test("the wrong passwords count as attempts to sign in, and are recorded", async () => {
  const { db, url, id, browser } = await start();

  for (let attempt = 0; attempt < 5; attempt++) {
    expect(await browser.setUpMfa("no-es-mi-clave")).toMatchObject({ status: 400 });
  }

  const limited = { status: 429, retryAfter: "900" };
  expect(await browser.setUpMfa()).toMatchObject(limited);
  expect(await openBrowser(url).logIn()).toMatchObject(limited);
  expect(await mfaOf(db, id)).toBeNull();
  const record = { actorId: id, action: "user.mfa_setup_failed", resourceId: id, changes: null };
  expect(await recordsOf(db)).toMatchObject(Array(5).fill(record));
});

test("the code can have the spaces that the application shows", async () => {
  const { browser, setUp, codeOf } = await start();
  const code = codeOf(await setUp());

  const answer = await browser.confirmMfa(` ${code.slice(0, 3)} ${code.slice(3)} `);

  expect(answer).toMatchObject({ status: 200 });
});

test("starting again gives another secret, and the one before does not work", async () => {
  const { browser, setUp, codeOf } = await start();
  const abandoned = await setUp();
  const secret = await setUp();

  expect(await browser.confirmMfa(codeOf(abandoned))).toMatchObject({ status: 400 });
  expect(await browser.confirmMfa(codeOf(secret))).toMatchObject({ status: 200 });
});

test.each([
  ["accepts", 200, -30],
  ["accepts", 200, 30],
  ["does not accept", 400, -60],
  ["does not accept", 400, 60],
])(
  "%s the code of a phone with its clock wrong (%i, %i seconds)",
  async (_what, status, seconds) => {
    const { browser, setUp, codeOf } = await start();
    const secret = await setUp();

    expect(await browser.confirmMfa(codeOf(secret, seconds))).toMatchObject({ status });
  },
);

test.each([
  ["000000", "El código no es correcto"],
  ["12345", "El código tiene 6 números"],
  ["1234567", "El código tiene 6 números"],
  ["12345a", "El código tiene 6 números"],
])("with %s it says why, and it is not on", async (code, message) => {
  const { db, id, browser, setUp } = await start();
  await setUp();

  const { status, body } = await browser.confirmMfa(code);

  expect(status).toBe(400);
  expect(body.error?.details).toEqual([{ field: "code", message }]);
  expect(await mfaOf(db, id)).toMatchObject({ enabledAt: null, recoveryCodeHashes: [] });
  expect(await recordsOf(db)).toEqual([]);
});

test("without starting there is nothing to confirm", async () => {
  const { db, id, browser } = await start();

  expect(await browser.confirmMfa("123456")).toMatchObject({ status: 409 });
  expect(await mfaOf(db, id)).toBeNull();
});

test("once it is on, it cannot be started or confirmed again", async () => {
  const { db, id, browser, setUp, codeOf } = await start();
  const secret = await setUp();
  await browser.confirmMfa(codeOf(secret));
  const before = await mfaOf(db, id);

  expect(await browser.setUpMfa()).toMatchObject({ status: 409 });
  // Nor does it say if a code is right: whoever found the session open could try them all.
  for (const code of [codeOf(secret), "000000"]) {
    expect(await browser.confirmMfa(code)).toMatchObject({ status: 409 });
  }

  expect(await mfaOf(db, id)).toEqual(before);
  expect(await recordsOf(db)).toHaveLength(1);
});

test("each person only turns on their own", async () => {
  const { db, url, browser, setUp, codeOf } = await start();
  const { id, email } = await createUser(db, eva);
  const other = openBrowser(url);
  await other.logIn({ ...ana, email, password });
  const secret = await setUp();
  const secretOfEva = await setUp(other);

  expect(await browser.confirmMfa(codeOf(secretOfEva))).toMatchObject({ status: 400 });
  expect(await browser.confirmMfa(codeOf(secret))).toMatchObject({ status: 200 });

  expect(await mfaOf(db, id)).toMatchObject({ enabledAt: null });
  expect(await other.confirmMfa(codeOf(secretOfEva))).toMatchObject({ status: 200 });
});

test("a secret that was copied from the row of another person does not work", async () => {
  const { db, url, ownerUrl, id, browser, setUp, codeOf } = await start();
  const { email } = await createUser(db, eva);
  const other = openBrowser(url);
  await other.logIn({ ...ana, email, password });
  await setUp();
  const secretOfEva = await setUp(other);
  await runSql(
    ownerUrl,
    `UPDATE "UserMfa" SET "encryptedSecret" =
      (SELECT "encryptedSecret" FROM "UserMfa" WHERE "userId" <> '${id}') WHERE "userId" = '${id}'`,
  );

  expect(await browser.confirmMfa(codeOf(secretOfEva))).toMatchObject({ status: 500 });
  expect(await mfaOf(db, id)).toMatchObject({ enabledAt: null });
});

test("of two confirmations at once, only the first one gives recovery codes", async () => {
  const { db, ownerUrl, browser, setUp, codeOf } = await start();
  const code = codeOf(await setUp());
  const confirm = () => browser.copy().confirmMfa(code);

  const answers = await together(ownerUrl, "UserMfa", [confirm, confirm]);

  expect(answers.map(statusOf)).toEqual([200, 409]);
  expect(await recordsOf(db)).toHaveLength(1);
});

test("starting again at the same time does not replace the one that was just confirmed", async () => {
  const { db, id, ownerUrl, browser, setUp, codeOf } = await start();
  const code = codeOf(await setUp());
  const before = await mfaOf(db, id);

  const answers = await together(ownerUrl, "UserMfa", [
    () => browser.confirmMfa(code),
    () => browser.copy().setUpMfa(),
  ]);

  expect(answers.map(statusOf)).toEqual([200, 409]);
  expect((await mfaOf(db, id))?.encryptedSecret).toBe(before?.encryptedSecret);
});

test("a code does not turn on a secret that was replaced meanwhile", async () => {
  const { db, id, ownerUrl, browser, setUp, codeOf } = await start();
  const code = codeOf(await setUp());

  const answers = await together(ownerUrl, "UserMfa", [
    () => browser.setUpMfa(),
    () => browser.copy().confirmMfa(code),
  ]);

  expect(answers.map(statusOf)).toEqual([200, 409]);
  expect(await mfaOf(db, id)).toMatchObject({ enabledAt: null });
});

test("the audit log says who turned it on", async () => {
  const { db, id, browser, setUp, codeOf } = await start();
  const { requestId } = await browser.confirmMfa(codeOf(await setUp()));

  expect(await recordsOf(db)).toMatchObject([
    {
      actorType: "USER",
      actorId: id,
      actorName: ana.email,
      action: "user.mfa_enabled",
      resourceId: id,
      projectId: null,
      changes: null,
      requestId,
    },
  ]);
});

test("without its record, it is not on", async () => {
  const { db, id, ownerUrl, browser, setUp, codeOf } = await start();
  const secret = await setUp();
  await runSql(ownerUrl, `ALTER TABLE "AuditLog" ADD CHECK ("action" <> 'user.mfa_enabled')`);

  expect(await browser.confirmMfa(codeOf(secret))).toMatchObject({ status: 500 });

  expect(await mfaOf(db, id)).toMatchObject({ enabledAt: null, recoveryCodeHashes: [] });
});
