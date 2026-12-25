import { expect, test, vi } from "vitest";
import { localEnv, start } from "./program.js";

vi.setConfig({ testTimeout: 10_000 });

async function startSlowApi(APP_ENV = "develop") {
  const env = { ...localEnv(), APP_ENV, NODE_ENV: "production" };
  const api = start(["tests/fixtures/slow-api.ts", "api"], env);
  await vi.waitFor(() => expect(api.output).toMatch(/port \d+"/), { timeout: 4_000 });
  const url = `http://localhost:${/port (\d+)/.exec(api.output)?.[1]}`;

  // Returns when the API already has the request, and its answer comes later.
  const request = async (route: string) => {
    const answer = fetch(url + route).then((response) => response.text());
    answer.catch(() => {});
    await vi.waitFor(() => expect(api.output).toContain(`Received ${route}`));
    return { answer };
  };
  return { api, url, request };
}

test.each(["SIGTERM", "SIGINT"] as const)(
  "with %s, answers what is in progress, accepts nothing else and ends",
  async (signal) => {
    const { api, url, request } = await startSlowApi();
    const { answer } = await request("/slow");

    api.kill(signal);
    await vi.waitFor(() => expect(api.output).toContain(`${signal} received`));

    await expect(fetch(`${url}/another`)).rejects.toMatchObject({
      cause: { code: "ECONNREFUSED" },
    });
    await expect(answer).resolves.toBe("done");
    await api.endsWith(0);
  },
);

test("ends when the time is up, even if there is a request that never ends", async () => {
  const { api, request } = await startSlowApi();
  const { answer } = await request("/endless");

  const asked = performance.now();
  api.kill("SIGTERM");
  await expect(answer).rejects.toThrow();
  await api.endsWith(1);

  expect(performance.now() - asked).toBeGreaterThan(1_400);
  expect(api.output).toContain("still in progress after 1.5 seconds");
});

test("ends at once when it is asked twice", async () => {
  const { api, request } = await startSlowApi();
  await request("/endless");

  api.kill("SIGINT");
  await vi.waitFor(() => expect(api.output).toContain("SIGINT received"));
  api.kill("SIGINT");

  await vi.waitFor(() => expect(api.isRunning()).toBe(false));
  expect(api.output).not.toContain("still in progress");
});

test("a program that is stuck ends by itself, and one that is fine goes on", async () => {
  const [stuck, fine, local] = await Promise.all([
    startSlowApi(),
    startSlowApi(),
    startSlowApi("local"),
  ]);
  await Promise.all([stuck.request("/stuck"), local.request("/stuck")]);

  // It cannot answer to Docker any more.
  stuck.api.kill("SIGTERM");
  await stuck.api.endsWith("SIGKILL");

  const lines = stuck.api.lines();
  expect(lines.at(-1)).toMatchObject({
    level: "fatal",
    service: "api",
    requestId: lines[0].requestId,
    msg: expect.stringContaining("Stuck for 3 seconds"),
  });
  const { answer } = await fine.request("/slow");
  await expect(answer).resolves.toBe("done");
  // On a machine to develop, it can be waiting in a breakpoint.
  expect(local.api.isRunning()).toBe(true);
});
