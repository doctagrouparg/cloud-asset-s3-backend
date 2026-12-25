import { randomUUID } from "node:crypto";
import { expect, inject, onTestFinished, test, vi } from "vitest";
import { localEnv, start, takePort } from "./program.js";
import { startRedisProxy } from "./redis-proxy.js";

const redisUrl = inject("redisUrl");
const lossyRedisUrl = inject("lossyRedisUrl");
// Nothing listens there, so it is like having Redis off.
const noRedisUrl = "redis://localhost:1";

const redis = await startRedisProxy(redisUrl);
const env = { ...localEnv(), REDIS_URL: redis.url };

// The queues take REDIS_URL from the environment as soon as they are imported.
for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
const { createQueue } = await import("../src/lib/queues.js");
const { currentIds, logger } = await import("../src/shared/logger.js");

vi.setConfig({ testTimeout: 20_000 });

// Each test has its own queue, and leaves nothing in Redis: it can be the one of the environment.
function createTestQueue() {
  const name = `test-${randomUUID()}`;
  const queue = createQueue<"assetId">(name);
  onTestFinished(async () => {
    await queue.obliterate({ force: true });
    await queue.close();
  });
  return {
    queue,
    add: (id: string) => queue.add("test", { assetId: id }, { jobId: id }),
    count: () => queue.getJobCounts("waiting", "active", "completed"),
    startWorker: ({ url = redisUrl, jobMs = 0, lockMs = 30_000 }) =>
      start(["tests/fixtures/queue-worker.ts", "worker", name, String(jobMs), String(lockMs)], {
        ...env,
        REDIS_URL: url,
      }),
  };
}

// A line of the log that says this, about this job.
const says = (text: string, id?: string) => (line: Record<string, unknown>) =>
  `${line.msg}`.includes(text) && line.jobId === id;

test("a job only carries identifiers", async () => {
  const { queue, add } = createTestQueue();
  await add("one");

  const client = await queue.getBackend().client;
  const data = JSON.parse(`${await client.hget(queue.toKey("one"), "data")}`);
  // The one of the request goes with it, to find both in the log.
  expect(data).toEqual({ assetId: "one", requestId: currentIds().requestId });
});

test("when it is asked to stop, a worker finishes its job and takes no other", async () => {
  const { add, count, startWorker } = createTestQueue();
  await add("one");
  await add("two");
  const worker = startWorker({ jobMs: 1_000 });
  await worker.logs(says("Job started", "one"));

  worker.kill("SIGTERM");
  await worker.endsWith(0);

  expect(worker.lines().some(says("Job completed", "one"))).toBe(true);
  expect(worker.lines().some(says("Job started", "two"))).toBe(false);
  expect(await count()).toEqual({ waiting: 1, active: 0, completed: 1 });
});

test("when a worker dies, another one does its job", async () => {
  const { add, count, startWorker } = createTestQueue();
  await add("one");
  const dead = startWorker({ jobMs: 60_000, lockMs: 1_000 });
  await dead.logs(says("Job started", "one"));
  dead.kill("SIGKILL");

  const another = startWorker({ lockMs: 1_000 });
  expect(await another.logs(says("Job started", "one"))).toMatchObject({ attempt: 2 });

  await vi.waitFor(async () => {
    expect(await count()).toEqual({ waiting: 0, active: 0, completed: 1 });
  });
});

test("a worker waits for Redis, and carries on by itself each time that it is back", async () => {
  const { add, startWorker } = createTestQueue();
  const itsRedis = await startRedisProxy(redisUrl);
  await itsRedis.turnOff();
  const worker = startWorker({ url: itsRedis.url });
  await worker.logs(says("Redis: ECONNREFUSED"));
  expect(worker.lines().some(says("Started"))).toBe(false);

  await itsRedis.turnOn();
  await add("one");
  await worker.logs(says("Job completed", "one"));

  worker.output = "";
  await itsRedis.turnOff();
  await worker.logs(says("Redis: ECONNREFUSED"));
  await itsRedis.turnOn();
  await add("two");
  await worker.logs(says("Job completed", "two"));
});

test("a worker that is waiting for Redis ends when it is asked to", async () => {
  const worker = start(["src/main.ts", "image-worker"], { ...env, REDIS_URL: noRedisUrl });
  await worker.logs(says("Redis: ECONNREFUSED"));

  worker.kill("SIGTERM");

  await worker.endsWith(0);
});

test.skipIf(!lossyRedisUrl)("a worker does not start if Redis can lose jobs", async () => {
  const worker = start(["src/main.ts", "image-worker"], { ...env, REDIS_URL: `${lossyRedisUrl}` });

  await worker.endsWith(1);

  expect(worker.output).toContain("maxmemory-policy noeviction");
  expect(worker.output).toContain("appendonly yes");
});

test("without Redis, adding a job fails instead of waiting, and it is not repeated later", async () => {
  const logged = vi.spyOn(logger, "error").mockImplementation(() => {});
  await redis.turnOff();
  const { add, count } = createTestQueue();

  await expect(add("one")).rejects.toThrow("Command timed out");
  expect(logged).toHaveBeenCalledWith("Redis: ECONNREFUSED");

  await redis.turnOn();
  // It gets there late, and adding it again changes nothing.
  await vi.waitFor(async () => expect(await count()).toMatchObject({ waiting: 1 }), {
    timeout: 5_000,
  });
  await add("one");
  expect(await count()).toMatchObject({ waiting: 1 });
});

test("the API answers without Redis", async () => {
  const { port, release } = await takePort();
  await release();
  start(["src/main.ts", "api"], { ...env, PORT: port, REDIS_URL: noRedisUrl });

  const request = () => fetch(`http://localhost:${port}/api/v1`);
  const response = await vi.waitFor(request, { timeout: 4_000 });

  expect(response.status).toBe(404);
});
