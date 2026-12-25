import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { localEnv, start, takePort } from "./program.js";
import { startProxy } from "./proxy.js";

vi.setConfig({ testTimeout: 30_000 });

const ok = { status: 200, body: "OK" };
// The whole answer, so it does not say what is wrong.
const notReady = { status: 503, body: "Service Unavailable" };

async function startApi(env: Record<string, string>) {
  const { port, release } = await takePort();
  await release();
  const api = start(["src/main.ts", "api"], { ...localEnv(), PORT: port, ...env });
  await api.logs(({ msg }) => msg === `API listening on port ${port}`);

  const ask = async (path: string) => {
    const response = await fetch(`http://localhost:${port}${path}`);
    return { status: response.status, body: await response.text() };
  };
  const reasons = () => api.lines().filter(({ msg }) => msg.endsWith("the API is not ready"));
  return { api, ask, reasons };
}

// What the API needs, each one with a way to turn it off only for this API.
async function createNeeds() {
  const database = await startProxy(localEnv().DATABASE_URL);
  const redis = await startProxy(localEnv().REDIS_URL);
  const folder = await mkdtemp(join(tmpdir(), "cloud-asset-s3-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return {
    env: { DATABASE_URL: database.url, REDIS_URL: redis.url, TEMP_DIR: folder },
    PostgreSQL: database,
    Redis: redis,
    "The temporary area": {
      turnOff: () => chmod(folder, 0o500),
      turnOn: () => chmod(folder, 0o700),
    },
  };
}

test("when it has everything, the API is ready, and asking it leaves nothing behind", async () => {
  const { env } = await createNeeds();
  const { api, ask } = await startApi(env);

  expect(await ask("/health")).toEqual(ok);
  expect(await ask("/ready")).toEqual(ok);

  expect(api.lines()).toHaveLength(1);
  expect(await readdir(env.TEMP_DIR)).toEqual([]);
});

test.each(["PostgreSQL", "Redis", "The temporary area"] as const)(
  "%s fails: the API is alive but not ready, the log says why, and it recovers by itself",
  async (name) => {
    const { env, [name]: need } = await createNeeds();
    const { ask, reasons } = await startApi(env);
    expect(await ask("/ready")).toEqual(ok);

    await need.turnOff();
    expect(await ask("/ready")).toEqual(notReady);
    expect(await ask("/health")).toEqual(ok);
    expect(reasons()).toMatchObject([
      { level: "error", msg: expect.stringContaining(name), err: expect.anything() },
    ]);

    await need.turnOn();
    await vi.waitFor(async () => expect(await ask("/ready")).toEqual(ok), { timeout: 10_000 });
  },
);

test("PostgreSQL never answers: the API does not wait, and checks once for all who ask", async () => {
  // It accepts the connections, and never says anything.
  const { port, release } = await takePort();
  onTestFinished(() => {
    release();
  });
  const { ask, reasons } = await startApi({ DATABASE_URL: `postgresql://localhost:${port}/none` });

  const answers = await Promise.all([ask("/ready"), ask("/ready"), ask("/ready")]);

  expect(answers).toEqual([notReady, notReady, notReady]);
  expect(reasons()).toMatchObject([{ err: { message: "It took more than 5 seconds" } }]);
});
