import { randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { expect, inject, onTestFinished, test, vi } from "vitest";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { localEnv, start } from "./program.js";

// The first time, Prisma downloads its engine.
vi.setConfig({ testTimeout: 60_000 });

const migrate = (ownerUrl: string, folder?: string) =>
  start(
    [resolve("src/main.ts"), "migrate"],
    { DATABASE_OWNER_URL: ownerUrl, CHECKPOINT_DISABLE: "1" },
    folder,
  );

const connect = (connectionString: string) => {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  onTestFinished(() => client.$disconnect());
  return client;
};

// Each test has its own database, so that it starts empty.
async function createDatabase() {
  const { ownerUrl, appUrl } = inject("database");
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  const urlOf = (url: string) => Object.assign(new URL(url), { pathname: name }).href;

  const server = connect(ownerUrl);
  await server.$executeRawUnsafe(`CREATE DATABASE ${name}`);
  onTestFinished(async () => {
    await server.$executeRawUnsafe(`DROP DATABASE ${name} WITH (FORCE)`);
  });
  return { ownerUrl: urlOf(ownerUrl), appUrl: urlOf(appUrl) };
}

// What a later version would bring: the same migrations and a new one.
async function addMigration(name: string, sql: string) {
  const folder = await mkdtemp(join(tmpdir(), "cloud-asset-s3-"));
  onTestFinished(() => rm(folder, { recursive: true }));

  await cp("prisma.config.ts", join(folder, "prisma.config.ts"));
  await cp("prisma", join(folder, "prisma"), { recursive: true });
  await symlink(resolve("node_modules"), join(folder, "node_modules"));
  await mkdir(join(folder, "prisma/migrations", name));
  await writeFile(join(folder, "prisma/migrations", name, "migration.sql"), sql);
  return folder;
}

const appliedIn = (ownerUrl: string) =>
  connect(ownerUrl).$queryRaw<{ migration_name: string }[]>`
    SELECT * FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name`;

const migrations = (await readdir("prisma/migrations", { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => name)
  .sort();

test("applies everything in an empty database, and changes nothing the second time", async () => {
  const { ownerUrl } = await createDatabase();

  await migrate(ownerUrl).endsWith(0);
  const applied = await appliedIn(ownerUrl);
  expect(applied.map(({ migration_name }) => migration_name)).toEqual(migrations);

  await migrate(ownerUrl).endsWith(0);
  expect(await appliedIn(ownerUrl)).toEqual(applied);
});

test("applies each migration only once when two run at the same time", async () => {
  const { ownerUrl } = await createDatabase();

  await Promise.all([migrate(ownerUrl).endsWith(0), migrate(ownerUrl).endsWith(0)]);

  const applied = await appliedIn(ownerUrl);
  expect(applied.map(({ migration_name }) => migration_name)).toEqual(migrations);
});

test("does not let the application create, change or drop a table", async () => {
  const { ownerUrl, appUrl } = await createDatabase();
  await migrate(ownerUrl).endsWith(0);
  await connect(ownerUrl).$executeRaw`CREATE TABLE things (id int)`;
  const app = connect(appUrl);

  for (const sql of [
    "CREATE TABLE others (id int)",
    "ALTER TABLE things ADD COLUMN name text",
    "DROP TABLE things",
  ]) {
    // The code of PostgreSQL for a missing permission.
    await expect(app.$executeRawUnsafe(sql), sql).rejects.toThrow("42501");
  }
});

test("lets the application read and write in what a later migration creates", async () => {
  const { ownerUrl, appUrl } = await createDatabase();
  // Only in a new database can everybody use this schema. "prisma migrate reset" creates it again.
  await connect(ownerUrl).$executeRaw`REVOKE ALL ON SCHEMA public FROM PUBLIC`;
  await migrate(ownerUrl).endsWith(0);
  const sql = "CREATE TABLE things (id serial PRIMARY KEY, name text NOT NULL)";
  await migrate(ownerUrl, await addMigration("20990101000000_things", sql)).endsWith(0);

  const env = { ...localEnv(), DATABASE_URL: appUrl };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { prisma } = await import("../src/lib/prisma.js");
  onTestFinished(() => prisma.$disconnect());

  await prisma.$executeRaw`INSERT INTO things (name) VALUES ('first'), ('second')`;
  await prisma.$executeRaw`UPDATE things SET name = 'changed' WHERE id = 1`;
  await prisma.$executeRaw`DELETE FROM things WHERE id = 2`;
  expect(await prisma.$queryRaw`SELECT * FROM things`).toEqual([{ id: 1, name: "changed" }]);
});

test("ends with an error that says which migration failed, without showing the connection", async () => {
  const { ownerUrl } = await createDatabase();
  const name = "20990101000000_broken";
  const program = migrate(
    ownerUrl,
    await addMigration(name, "ALTER TABLE missing ADD COLUMN x int"),
  );

  await program.endsWith(1);

  const { level, msg } = program.lines().at(-1);
  expect(level).toBe("fatal");
  expect(msg).toContain(`Migration name: ${name}`);
  expect(msg).toContain('relation "missing" does not exist');
  expect(program.output).not.toContain(`:${new URL(ownerUrl).password}@`);
});

test("does not show the data that made a migration fail", async () => {
  const { ownerUrl } = await createDatabase();
  const sql = `
    CREATE TABLE things (name text);
    INSERT INTO things VALUES ('ana.jpg'), ('ana.jpg');
    CREATE UNIQUE INDEX things_name ON things (name);
  `;
  const program = migrate(ownerUrl, await addMigration("20990101000000_things", sql));

  await program.endsWith(1);

  expect(program.lines().at(-1).msg).toContain('could not create unique index "things_name"');
  expect(program.output).not.toContain("ana.jpg");
});

test("cannot enter with the password of another environment, and does not show it", async () => {
  const { ownerUrl } = await createDatabase();
  const password = "the-one-of-another-environment";
  const program = migrate(Object.assign(new URL(ownerUrl), { password }).href);

  await program.endsWith(1);

  expect(program.output).toContain("Authentication failed");
  expect(program.output).not.toContain(password);
});

test("says that DATABASE_OWNER_URL is missing, without asking for the variables of the others", async () => {
  const program = start(["src/main.ts", "migrate"]);

  await program.endsWith(1);

  expect(program.output).toContain("DATABASE_OWNER_URL");
  expect(program.output).not.toContain("APP_ENV");
});
