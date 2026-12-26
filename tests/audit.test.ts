import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { Db } from "../src/lib/create-client.js";
import { type Actor, createAuditModule, system } from "../src/modules/audit/index.js";
import { createUsersModule } from "../src/modules/users/index.js";
import { withIds } from "../src/shared/logger.js";
import { createMigratedDatabase, runSql } from "./database.js";

vi.setConfig({ testTimeout: 30_000 });

const ana: Actor = { type: "USER", id: randomUUID(), name: "ana@ejemplo.test", ip: "203.0.113.7" };
const entry = { action: "user.created", resourceId: "1", projectId: null } as const;
const admin = { email: "ana@ejemplo.test", name: "Ana", password: "una-buena-clave" };

const recordsOf = (db: Db) => db.orm.public.AuditLog.all();

test("a record says who, what, when, from where, in which project and in which request", async () => {
  const { db } = await createMigratedDatabase();
  const audit = createAuditModule({ db }).service;
  const [requestId, projectId] = [randomUUID(), randomUUID()];
  const changes = { name: { from: "Norte", to: "Sur" }, enabled: { from: null, to: true } };
  const begin = Date.now();

  await withIds({ requestId }, () => audit.record({ ...entry, actor: ana, projectId, changes }));

  const [record, ...others] = await recordsOf(db);
  expect(others).toEqual([]);
  expect(record).toEqual({
    id: expect.any(String),
    actorType: "USER",
    actorId: ana.id,
    actorName: ana.name,
    ip: ana.ip,
    projectId,
    action: "user.created",
    resourceId: "1",
    changes,
    requestId,
    createdAt: expect.any(Date),
  });
  expect(Math.abs(Number(record?.createdAt) - begin)).toBeLessThan(5000);
});

test("what a program does by itself is of the system", async () => {
  const { db } = await createMigratedDatabase();

  await createAuditModule({ db }).service.record({ ...entry, actor: system });

  expect(await recordsOf(db)).toMatchObject([
    { actorType: "SYSTEM", actorId: null, actorName: system.name, ip: null, changes: null },
  ]);
});

test("a change that fails leaves no record", async () => {
  const { db } = await createMigratedDatabase();

  const failed = db.transaction(async (tx) => {
    await createAuditModule({ db: tx }).service.record({ ...entry, actor: ana });
    throw new Error("It failed after that");
  });

  await expect(failed).rejects.toThrow("It failed after that");
  expect(await recordsOf(db)).toEqual([]);
});

test("a change whose record cannot be saved is not saved either", async () => {
  const { db, ownerUrl } = await createMigratedDatabase();
  await runSql(ownerUrl, `ALTER TABLE "AuditLog" ADD CHECK ("action" <> 'user.created')`);

  const failed = createUsersModule({ db }).service.createFirstSuperAdmin(admin);

  await expect(failed).rejects.toThrow("violates check constraint");
  expect(await db.orm.public.User.all()).toEqual([]);
});

test("nobody can change a record or delete it, not even with the user of the programs", async () => {
  const { db, appUrl } = await createMigratedDatabase();
  await createAuditModule({ db }).service.record({ ...entry, actor: ana });
  const before = await recordsOf(db);

  for (const sql of [
    `UPDATE "AuditLog" SET "actorName" = 'eva@ejemplo.test'`,
    'DELETE FROM "AuditLog"',
    'TRUNCATE "AuditLog"',
  ]) {
    // The code of PostgreSQL for a missing permission.
    await expect(runSql(appUrl, sql), sql).rejects.toMatchObject({ code: "42501" });
  }
  expect(await recordsOf(db)).toEqual(before);
});

test.each([
  "password",
  "keyHash",
  "apiKey",
  "refreshToken",
  "webhookSecret",
  "cookie",
  "recoveryCodes",
])("does not accept what %s had or has", async (field) => {
  const { db } = await createMigratedDatabase();
  const { record } = createAuditModule({ db }).service;

  const rejected = record({ ...entry, actor: ana, changes: { [field]: { to: "una-clave" } } });

  await expect(rejected).rejects.toThrow(field);
  await expect(rejected).rejects.not.toThrow("una-clave");
  expect(await recordsOf(db)).toEqual([]);
});
