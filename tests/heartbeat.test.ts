import { hostname } from "node:os";
import { expect, test, vi } from "vitest";
import { logger } from "../src/shared/logger.js";
import { localEnv, start } from "./program.js";

// The other files start the same programs at the same time, and those leave the same heartbeats. So
// this one has its own database in the same Redis.
const env = { ...localEnv(), REDIS_URL: `${localEnv().REDIS_URL}/1` };
for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
const { redis } = await import("../src/lib/redis.js");
const { hasHeartbeat, startHeartbeat } = await import("../src/lib/heartbeat.js");
// It can have the ones of a moment ago, when the tests run inside the containers.
await redis.flushdb();

vi.setConfig({ testTimeout: 20_000 });

const checkHealth = (name: string, values = env) => start(["src/healthcheck.ts", name], values);

test.each(["image-worker", "video-worker", "scheduler"])(
  "%s is healthy from the start, and until 3 minutes after its last heartbeat",
  async (name) => {
    const key = `heartbeat:${name}:${hostname()}`;
    const before = checkHealth(name);
    await before.endsWith(1);
    expect(before.lines()).toMatchObject([{ msg: "No heartbeat in the last 3 minutes" }]);

    start(["src/main.ts", name], env);
    await vi.waitFor(async () => expect(await redis.exists(key)).toBe(1), { timeout: 10_000 });

    await checkHealth(name).endsWith(0);
    // When Redis is going to delete it.
    const ms = await redis.pttl(key);
    expect(ms).toBeGreaterThan(170_000);
    expect(ms).toBeLessThanOrEqual(180_000);
  },
);

test("a heartbeat that fails only leaves a line, and a minute later there is another", async () => {
  const log = vi.spyOn(logger, "error").mockReturnValue();
  vi.spyOn(redis, "set").mockRejectedValueOnce(new Error("off"));
  vi.useFakeTimers({ toFake: ["setInterval"] });

  startHeartbeat();
  await vi.waitFor(() => expect(log).toHaveBeenCalledWith("Redis: off"));

  vi.advanceTimersByTime(58_000);
  expect(await hasHeartbeat()).toBe(false);

  vi.advanceTimersByTime(2_000);
  await vi.waitFor(async () => expect(await hasHeartbeat()).toBe(true));
});

test("without Redis nobody can see the heartbeat, so it is not healthy", async () => {
  const check = checkHealth("image-worker", { ...env, REDIS_URL: "redis://localhost:1" });

  await check.endsWith(1);
  expect(check.output).toContain("Redis: ECONNREFUSED");
});
