import {
  type Job,
  type JobsOptions,
  type Processor,
  Queue,
  Worker,
  type WorkerOptions,
} from "bullmq";
import { env } from "../config/env.js";
import { currentIds, logger, withIds } from "../shared/logger.js";
import { runUntilStopped } from "../shared/shutdown.js";
import { startHeartbeat } from "./heartbeat.js";
import { checkRedis, logRedisError } from "./redis.js";

// A job only says what it is about: createQueue<"assetId">("images"). Its worker looks for the rest
// in the database.
export type JobData<Id extends `${string}Id`> = Record<Id, string> & { requestId?: string };

// The ID of the request that adds a job goes with it, to find both in the logs.
class TracedQueue<Id extends `${string}Id`> extends Queue<
  JobData<Id>,
  void,
  string,
  JobData<Id>,
  void,
  string
> {
  override add(name: string, data: JobData<Id>, options?: JobsOptions) {
    return super.add(name, { ...data, requestId: currentIds().requestId }, options);
  }
}

// To add jobs. When Redis does not answer, add() fails after two seconds, because someone can be
// waiting for the API. The job may still get there when Redis is back, so its ID always has to be
// the same one: Redis ignores the jobs that it already has.
export const createQueue = <Id extends `${string}Id`>(name: string) => {
  const queue = new TracedQueue<Id>(name, {
    connection: { url: env.REDIS_URL, commandTimeout: 2_000 },
    // Without these two, if Redis is off when the program starts, add() never fails or always does.
    skipWaitingForReady: true,
    skipVersionCheck: true,
  });
  queue.on("error", logRedisError);
  return queue;
};

// To do the jobs of a queue. It logs when each one starts and how it ends, and everything that "run"
// logs has the identifiers of its job.
export const createWorker = <Id extends `${string}Id`>(
  queue: string,
  run: Processor<JobData<Id>, void>,
  options: Omit<WorkerOptions, "connection"> = {},
) => {
  // A job that does not come from a request, like a scheduled task, is followed by its own ID.
  const inJob = <Result>(job: Job<JobData<Id>>, then: () => Result) =>
    withIds({ requestId: `${job.id}`, ...job.data, jobId: `${job.id}` }, then);

  const worker = new Worker<JobData<Id>, void>(
    queue,
    (job, ...rest) => inJob(job, () => run(job, ...rest)),
    { ...options, connection: { url: env.REDIS_URL } },
  );
  worker.on("error", logRedisError);

  const msOf = (job: Job) => Date.now() - Number(job.processedOn);
  worker.on("active", (job) => {
    inJob(job, () => logger.info({ queue, attempt: job.attemptsStarted }, "Job started"));
  });
  worker.on("completed", (job) => {
    inJob(job, () => logger.info({ queue, ms: msOf(job) }, "Job completed"));
  });
  worker.on("failed", (job, err) => {
    if (job) inJob(job, () => logger.error({ queue, ms: msOf(job), err }, "Job failed"));
  });
  return worker;
};

// Runs the workers of a program until it is asked to stop. Then, each one finishes the job that it
// has and takes no other.
export async function runWorkers(createWorkers: () => Worker[]) {
  let workers: Worker[] = [];
  // Before anything else, because it can also be asked to stop while it waits for Redis.
  runUntilStopped(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
  });

  await checkRedis();

  workers = createWorkers();
  startHeartbeat();
  logger.info("Started");
}
