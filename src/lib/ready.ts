import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { env } from "../config/env.js";
import { logger } from "../shared/logger.js";
import { prisma } from "./prisma.js";
import { redis } from "./redis.js";

// What the API needs to do its work.
const checks = {
  PostgreSQL: () => prisma.$queryRaw`SELECT 1`,
  Redis: () => redis.ping(),
  "The temporary area": async () => {
    const file = join(env.TEMP_DIR, "ready-check");
    await writeFile(file, "ok");
    await rm(file, { force: true });
  },
};

const timeLimit = async () => {
  await sleep(5_000);
  throw new Error("It took more than 5 seconds");
};

const passes = async ([name, check]: [string, () => Promise<unknown>]) => {
  try {
    await Promise.race([check(), timeLimit()]);
    return true;
  } catch (err) {
    // The reason stays here: anybody can ask if the API is ready.
    logger.error({ err }, `${name} does not work: the API is not ready`);
    return false;
  }
};

let inProgress: Promise<boolean> | undefined;

// The ones that ask at the same time share one check, however many they are.
export const isReady = () => {
  inProgress ??= Promise.all(Object.entries(checks).map(passes)).then((results) => {
    inProgress = undefined;
    return results.every(Boolean);
  });
  return inProgress;
};
