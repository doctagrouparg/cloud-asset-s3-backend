import { type ConnectionOptions, Queue, type Worker } from "bullmq";
import { env } from "../config/env.js";
import { runUntilStopped } from "../shared/shutdown.js";
import { checkRedis, logRedisError } from "./redis.js";

// A job only says what it is about: createQueue<"assetId">("images"). Its worker looks for the rest
// in the database.
export type JobData<Id extends `${string}Id`> = Record<Id, string>;

// To add jobs. When Redis does not answer, add() fails after two seconds, because someone can be
// waiting for the API. The job may still get there when Redis is back, so its ID always has to be
// the same one: Redis ignores the jobs that it already has.
export const createQueue = <Id extends `${string}Id`>(name: string) => {
  const queue = new Queue<JobData<Id>>(name, {
    connection: { url: env.REDIS_URL, commandTimeout: 2_000 },
    // Without these two, if Redis is off when the program starts, add() never fails or always does.
    skipWaitingForReady: true,
    skipVersionCheck: true,
  });
  queue.on("error", logRedisError);
  return queue;
};

// Runs the workers of a program until it is asked to stop. Then, each one finishes the job that it
// has and takes no other.
export async function runWorkers(
  program: string,
  createWorkers: (connection: ConnectionOptions) => Worker[],
) {
  let workers: Worker[] = [];
  // Before anything else, because it can also be asked to stop while it waits for Redis.
  runUntilStopped(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
  });

  await checkRedis();

  workers = createWorkers({ url: env.REDIS_URL });
  for (const worker of workers) worker.on("error", logRedisError);
  console.info(`${program} started`);
}
