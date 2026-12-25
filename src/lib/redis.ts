import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { logger } from "../shared/logger.js";

// ioredis and BullMQ connect again on their own, so each attempt that fails only needs a line.
export const logRedisError = (error: NodeJS.ErrnoException) => {
  // When a name has more than one address, the message is empty.
  logger.error(`Redis: ${error.message || error.code}`);
};

// For everything that is not a queue. When Redis does not answer, it fails after two seconds.
export const redis = new Redis(env.REDIS_URL, { commandTimeout: 2_000 });
redis.on("error", logRedisError);

// What INFO has to say, and the option of Redis that it comes from. With any other value, Redis can
// lose jobs without telling anyone.
const needed = {
  "aof_enabled:1": "appendonly yes",
  "maxmemory_policy:noeviction": "maxmemory-policy noeviction",
};

// Waits until Redis answers. If it can lose jobs, the program ends and says how to configure it.
export async function checkRedis() {
  if (redis.status !== "ready") await new Promise((resolve) => redis.once("ready", resolve));
  const info = await redis.info();

  const missing = Object.entries(needed).flatMap(([line, option]) =>
    info.includes(line) ? [] : option,
  );
  if (missing.length > 0) {
    logger.fatal(`Redis can lose jobs. It has to start with: ${missing.join(", ")}`);
    process.exit(1);
  }
}
