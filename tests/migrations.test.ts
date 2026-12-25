import { execFileSync } from "node:child_process";
import {
  appendFile,
  cp,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import contract from "../src/generated/prisma/contract.json" with { type: "json" };
import { createDatabase, migrate, runSql } from "./database.js";
import { start } from "./program.js";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true }))));

// What a later version would bring: the same code, with one more table. It still has no migration.
async function createLaterVersion(table: string) {
  const folder = await mkdtemp(join(tmpdir(), "cloud-asset-s3-"));
  folders.push(folder);

  for (const name of ["package.json", "prisma", "prisma.config.ts", "src", "tsconfig.json"]) {
    await cp(name, join(folder, name), { recursive: true });
  }
  await symlink(resolve("node_modules"), join(folder, "node_modules"));
  const model = `
model ${table} {
  id   Int    @id @default(autoincrement())
  name String
}`;
  await appendFile(join(folder, "prisma/contract.prisma"), model);
  prisma(folder, "contract", "emit");
  return folder;
}

const prisma = (cwd: string, ...args: string[]) =>
  execFileSync("node_modules/.bin/prisma", args, { cwd, encoding: "utf8", stdio: "pipe" });

const migrationsIn = async (folder = ".") => {
  const names = await readdir(join(folder, "prisma/migrations/app"));
  return names.filter((name) => name !== "refs").sort();
};

// As a person would do it: Prisma writes it, and the SQL is added by hand.
async function addMigration(folder: string, ...sql: string[]) {
  prisma(folder, "migration", "plan", "--name", "things");
  const name = (await migrationsIn(folder)).at(-1) as string;
  if (sql.length > 0) {
    const file = join(folder, "prisma/migrations/app", name, "migration.ts");
    const steps = JSON.stringify(sql.map((sql) => ({ description: "by hand", sql })));
    const operation = `{ id: "by-hand", label: "By hand", operationClass: "data",
      target: { id: "postgres" }, precheck: [], execute: ${steps}, postcheck: [] }`;
    const code = (await readFile(file, "utf8")).replace("return [", `return [${operation},`);
    await writeFile(file, code);
    execFileSync(process.execPath, [file], { cwd: folder, stdio: "pipe" });
  }
  return name;
}

const appliedIn = (ownerUrl: string) =>
  runSql(ownerUrl, "SELECT * FROM prisma.ledger WHERE space = 'app' ORDER BY id");

let later: string;
let laterMigration: string;
beforeAll(async () => {
  later = await createLaterVersion("Thing");
  laterMigration = await addMigration(later);
});

test("there is a way from any version to the last one", async () => {
  const read = async (path: string) =>
    JSON.parse(await readFile(join("prisma/migrations/app", path), "utf8"));
  const last = contract.storage.storageHash;

  // If this fails, the schema changed without "pnpm run db:plan", or without "pnpm run db:migrate"
  // after it.
  expect((await read("refs/db.json")).hash).toBe(last);

  const migrations = await Promise.all(
    (await migrationsIn()).map(async (name) => ({
      name,
      ...(await read(`${name}/migration.json`)),
    })),
  );
  const starts = migrations.map(({ from }) => from);
  const deadEnds = migrations.filter(({ to }) => to !== last && !starts.includes(to));
  // If this fails, these come from another branch, and no other migration goes on from them.
  expect(deadEnds.map(({ name }) => name)).toEqual([]);
});

test("applies everything in an empty database, and changes nothing the second time", async () => {
  const { ownerUrl } = await createDatabase();

  await migrate(ownerUrl).endsWith(0);
  const applied = await appliedIn(ownerUrl);
  expect(applied.map(({ migration_name }) => migration_name)).toEqual(await migrationsIn());

  await migrate(ownerUrl).endsWith(0);
  expect(await appliedIn(ownerUrl)).toEqual(applied);
});

test("applies each migration only once when two run at the same time", async () => {
  const { ownerUrl } = await createDatabase();

  await Promise.all([migrate(ownerUrl).endsWith(0), migrate(ownerUrl).endsWith(0)]);

  const applied = await appliedIn(ownerUrl);
  expect(applied.map(({ migration_name }) => migration_name)).toEqual(await migrationsIn());
});

test("does not let the application create, change or drop a table", async () => {
  const { ownerUrl, appUrl } = await createDatabase();
  await migrate(ownerUrl).endsWith(0);

  for (const sql of [
    "CREATE TABLE others (id int)",
    'ALTER TABLE "User" ADD COLUMN nick text',
    'DROP TABLE "User"',
    // The ones of Prisma, not even to read them.
    "SELECT * FROM prisma.ledger",
  ]) {
    // The code of PostgreSQL for a missing permission.
    await expect(runSql(appUrl, sql), sql).rejects.toMatchObject({ code: "42501" });
  }
});

test("lets the application read and write in what a later migration creates", async () => {
  const { ownerUrl, appUrl } = await createDatabase();
  // Only in a new database can everybody use this schema.
  await runSql(ownerUrl, "REVOKE ALL ON SCHEMA public FROM PUBLIC");
  await migrate(ownerUrl).endsWith(0);

  const program = migrate(ownerUrl, later);

  await program.endsWith(0);
  expect(program.lines().map(({ msg }) => msg)).toContain(`Applied ${laterMigration}`);
  await runSql(appUrl, `INSERT INTO "Thing" (name) VALUES ('first'), ('second')`);
  await runSql(appUrl, `UPDATE "Thing" SET name = 'changed' WHERE id = 1`);
  await runSql(appUrl, `DELETE FROM "Thing" WHERE id = 2`);
  expect(await runSql(appUrl, 'SELECT * FROM "Thing"')).toEqual([{ id: 1, name: "changed" }]);
});

test("an older version starts with the database of a later one, and changes nothing", async () => {
  const { ownerUrl } = await createDatabase();
  await migrate(ownerUrl, later).endsWith(0);
  const applied = await appliedIn(ownerUrl);

  const program = migrate(ownerUrl);

  await program.endsWith(0);
  expect(program.lines().at(-1)).toMatchObject({ level: "warn", migrations: [laterMigration] });
  expect(await appliedIn(ownerUrl)).toEqual(applied);
});

test("fails if a change has no migration, or if the database has one of another branch", async () => {
  const { ownerUrl } = await createDatabase();
  await migrate(ownerUrl).endsWith(0);
  const branch = await createLaterVersion("Other");

  const forgotten = migrate(ownerUrl, branch);
  await forgotten.endsWith(1);
  expect(forgotten.lines().at(-1)).toMatchObject({
    level: "fatal",
    err: { code: "MIGRATION.PATH_UNREACHABLE" },
  });

  await migrate(ownerUrl, later).endsWith(0);
  await addMigration(branch);

  const other = migrate(ownerUrl, branch);
  await other.endsWith(1);
  expect(other.lines().at(-1)).toMatchObject({
    level: "fatal",
    err: { code: "MIGRATION.SIGNATURE_NOT_IN_GRAPH" },
  });
});

test("if one fails it says why, without the data or the connection, and applies nothing", async () => {
  const { ownerUrl } = await createDatabase();
  const broken = await createLaterVersion("Thing");
  await addMigration(
    broken,
    "CREATE TABLE files (name text)",
    "INSERT INTO files VALUES ('ana.jpg'), ('ana.jpg')",
    "CREATE UNIQUE INDEX files_name ON files (name)",
  );
  const program = migrate(ownerUrl, broken);

  await program.endsWith(1);

  const { level, err } = program.lines().at(-1);
  expect(level).toBe("fatal");
  expect(err.why).toContain('could not create unique index "files_name"');
  expect(err.meta).toMatchObject({ operationId: "by-hand", databaseUnchanged: true });
  expect(program.output).not.toMatch(/\(ana\.jpg\)/);
  expect(program.output).not.toContain(`:${new URL(ownerUrl).password}@`);
  expect(await appliedIn(ownerUrl)).toEqual([]);
});

test("cannot enter with the password of another environment, and does not show it", async () => {
  const { ownerUrl } = await createDatabase();
  const password = "the-one-of-another-environment";
  const program = migrate(Object.assign(new URL(ownerUrl), { password }).href);

  await program.endsWith(1);

  expect(program.output).toContain("password authentication failed");
  expect(program.output).not.toContain(password);
});

test("says that DATABASE_OWNER_URL is missing, without asking for the variables of the others", async () => {
  const program = start(["src/main.ts", "migrate"]);

  await program.endsWith(1);

  expect(program.output).toContain("DATABASE_OWNER_URL");
  expect(program.output).not.toContain("APP_ENV");
});
