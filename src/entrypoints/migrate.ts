import { spawnSync } from "node:child_process";
import { z } from "zod";
import { postgresUrl, readEnv } from "../config/read-env.js";

// Prisma takes it in prisma.config.ts. In the servers only this program has it, so it is not in
// env.ts, which the others use.
readEnv(z.object({ DATABASE_OWNER_URL: postgresUrl }));

// Applies the migrations that are missing, and ends. The other programs start after it.
const prisma = "node_modules/prisma/build/index.js";
const { status } = spawnSync(process.execPath, [prisma, "migrate", "deploy"], { stdio: "inherit" });

process.exitCode = status ?? 1;
