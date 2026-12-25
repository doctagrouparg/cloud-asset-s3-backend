import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { inject, onTestFinished } from "vitest";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { start } from "./program.js";

// Applies the migrations, with the program that does it in the servers.
export const migrate = (ownerUrl: string, folder?: string) =>
  start(
    [resolve("src/main.ts"), "migrate"],
    { DATABASE_OWNER_URL: ownerUrl, CHECKPOINT_DISABLE: "1" },
    folder,
  );

export const connect = (connectionString: string) => {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  onTestFinished(() => client.$disconnect());
  return client;
};

// Each test has its own database, so that it starts empty.
export async function createDatabase() {
  const { ownerUrl, appUrl } = inject("database");
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  const urlOf = (url: string) => Object.assign(new URL(url), { pathname: name }).href;

  const server = connect(ownerUrl);
  await server.$executeRawUnsafe(`CREATE DATABASE ${name}`);
  onTestFinished(async () => {
    // It waits for the connections that are still closing. With FORCE it would cut them, and the user
    // owner cannot cut the ones of app.
    await server.$executeRawUnsafe(`DROP DATABASE ${name}`);
  });
  return { ownerUrl: urlOf(ownerUrl), appUrl: urlOf(appUrl) };
}

export async function createMigratedDatabase() {
  const { ownerUrl, appUrl } = await createDatabase();
  await migrate(ownerUrl).endsWith(0);
  // With the user of the programs, and not with the one of the migrations.
  return { ownerUrl, appUrl, db: connect(appUrl) };
}
