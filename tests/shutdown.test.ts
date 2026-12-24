import { expect, test, vi } from "vitest";
import { start } from "./program.js";

async function startSlowApi() {
  const api = start(["tests/fixtures/slow-api.ts"]);
  await vi.waitFor(() => expect(api.output).toMatch(/port \d+\n/), { timeout: 4_000 });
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
