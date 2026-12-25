import { resolve } from "node:path";
import { createPostgresControlClient } from "@prisma/orm-postgres/control";
import { Client } from "pg";
import { z } from "zod";
import { postgresUrl, readEnv } from "../config/read-env.js";
import contract from "../generated/prisma/contract.json" with { type: "json" };
import { logger } from "../shared/logger.js";

// In the servers only this program has it, so it is not in env.ts, which the others use.
const { DATABASE_OWNER_URL } = readEnv(z.object({ DATABASE_OWNER_URL: postgresUrl }));

// If two run at the same time, the second one waits here. Without it, in an empty database Prisma
// would apply everything twice. It lasts as long as this connection.
const turn = new Client(DATABASE_OWNER_URL);
await turn.connect();
await turn.query("SELECT pg_advisory_lock(hashtext('cloud-asset-s3 migrate'))");

// Applies the migrations that are missing, and ends. The other programs start after it. The command
// of Prisma does the same, but it brings all its tools, and the image does not have them.
const client = createPostgresControlClient({ connection: DATABASE_OWNER_URL });
logger.info("Applying the migrations that are missing");
const result = await client.migrate({
  contract,
  migrationsDir: resolve("prisma/migrations"),
  // Prisma only uses it to write its advice.
  invocation: { cwd: process.cwd(), configPath: undefined, dbGiven: true },
});
await client.close();
await turn.end();

if (result.ok) {
  for (const { dirName } of result.value.applied) logger.info(`Applied ${dirName}`);
  logger.info(result.value.summary);
} else {
  const { code, meta } = result.failure;
  // This version is older than the last one that ran here. It already has everything it needs.
  const isAhead =
    code === "MIGRATION.SIGNATURE_NOT_IN_GRAPH" &&
    meta?.lastGraphHash === contract.storage.storageHash;
  if (!isAhead) throw result.failure;
  logger.warn({ migrations: meta?.missingMigrations }, "The database is ahead of this version");
}
