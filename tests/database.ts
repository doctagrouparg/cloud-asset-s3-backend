import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Client } from "pg";
import { expect, inject, onTestFinished, vi } from "vitest";
import { createClient } from "../src/lib/create-client.js";
import { start } from "./program.js";

// Applies the migrations, with the program that does it in the servers.
export const migrate = (ownerUrl: string, folder = ".") =>
  start([resolve(folder, "src/main.ts"), "migrate"], { DATABASE_OWNER_URL: ownerUrl }, folder);

// Runs it with the user of that address, without Prisma.
export async function runSql(url: string, sql: string) {
  const client = new Client(url);
  await client.connect();
  try {
    return (await client.query(sql)).rows;
  } finally {
    await client.end();
  }
}

// Each test has its own database, so that it starts empty.
export async function createDatabase() {
  const { ownerUrl, appUrl } = inject("database");
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  const urlOf = (url: string) => Object.assign(new URL(url), { pathname: name }).href;

  await runSql(ownerUrl, `CREATE DATABASE ${name}`);
  onTestFinished(async () => {
    // It waits for the connections that are still closing. With FORCE it would cut them, and the user
    // owner cannot cut the ones of app.
    await runSql(ownerUrl, `DROP DATABASE ${name}`);
  });
  return { ownerUrl: urlOf(ownerUrl), appUrl: urlOf(appUrl) };
}

export async function createMigratedDatabase() {
  const { ownerUrl, appUrl } = await createDatabase();
  await migrate(ownerUrl).endsWith(0);
  // With the user of the programs, and not with the one of the migrations.
  const db = createClient(appUrl);
  onTestFinished(() => db.close());
  return { ownerUrl, appUrl, db };
}

// Makes them arrive at the same time: all of them wait to write in the table, in that order, and only
// then they go on.
export async function together<Result>(
  ownerUrl: string,
  table: "Session" | "User",
  requests: (() => Promise<Result>)[],
) {
  const client = new Client(ownerUrl);
  await client.connect();
  try {
    await client.query(`BEGIN; LOCK TABLE "${table}" IN SHARE ROW EXCLUSIVE MODE`);
    const answers: Promise<Result>[] = [];
    for (const request of requests) {
      answers.push(request());
      const waiting = `SELECT 1 FROM pg_locks JOIN pg_database ON pg_database.oid = database
        WHERE datname = current_database() AND NOT granted`;
      await vi.waitFor(
        async () => expect((await client.query(waiting)).rows).toHaveLength(answers.length),
        { timeout: 10_000 },
      );
    }
    await client.query("COMMIT");
    return await Promise.all(answers);
  } finally {
    await client.end();
  }
}
