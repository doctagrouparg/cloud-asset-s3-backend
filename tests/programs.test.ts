import { setTimeout as sleep } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { start, takePort } from "./program.js";

test.each([
  ["api", "API listening"],
  ["image-worker", "image-worker started"],
  ["video-worker", "video-worker started"],
  ["scheduler", "scheduler started"],
])("%s runs until it is asked to end", async (name, started) => {
  const { port, release } = await takePort();
  await release();
  const program = start(["src/main.ts", name], {
    APP_ENV: "local",
    PORT: port,
    DATABASE_URL: "postgresql://app:local@localhost:5432/cloud_asset_s3",
  });
  await vi.waitFor(() => expect(program.output).toContain(started), { timeout: 4_000 });

  await sleep(200);
  expect(program.isRunning()).toBe(true);

  program.kill("SIGTERM");
  await program.endsWith(0);
});

test("migrate ends on its own", async () => {
  await start(["src/main.ts", "migrate"]).endsWith(0);
});

test.each([
  ["a program that does not exist", ["image-wroker"]],
  ["to start without a name", []],
])("rejects %s, and says which are the five", async (_, name) => {
  const program = start(["src/main.ts", ...name]);

  await program.endsWith(1);
  expect(program.output).toContain("api, image-worker, video-worker, scheduler, migrate");
});
