import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { z } from "zod";
import { postgresUrl, readEnv } from "../config/read-env.js";
import { logger } from "../shared/logger.js";

// Prisma takes it in prisma.config.ts. In the servers only this program has it, so it is not in
// env.ts, which the others use.
readEnv(z.object({ DATABASE_OWNER_URL: postgresUrl }));

// Applies the migrations that are missing, and ends. The other programs start after it.
const prisma = spawn(
  process.execPath,
  ["node_modules/prisma/build/index.js", "migrate", "deploy"],
  { stdio: ["ignore", "pipe", "pipe"] },
);
const ended = once(prisma, "close");
const rest = text(prisma.stderr);

// It says which one it is applying before it does it, so that a slow one can be seen.
for await (const line of createInterface(prisma.stdout)) {
  if (line) logger.info(line);
}

const [code] = await ended;
// If one failed, this says which one and why.
logger[code === 0 ? "info" : "fatal"]((await rest).trim());
process.exitCode = code ?? 1;
