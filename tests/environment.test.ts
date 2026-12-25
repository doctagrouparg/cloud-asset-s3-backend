import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { takePort } from "./program.js";

// Starts the environment to develop with Docker, so "pnpm test" does not run it: pnpm run
// test:environment. It is a copy with its own name and port, so the one in use is not touched.
const folder = await mkdtemp(join(tmpdir(), "cloud-asset-s3-"));
const { port, release } = await takePort();

const run = async (command: string, ...args: string[]) =>
  (await promisify(execFile)(command, args, { cwd: folder })).stdout.trim();
const make = (...args: string[]) => run("make", ...args);
const compose = (...args: string[]) => run("docker", "compose", ...args);

const callApi = async () => (await fetch(`http://localhost:${port}/api/v1`)).text();
const sql = (query: string) =>
  compose("exec", "-T", "postgres", "psql", "-U", "owner", "-d", "cloud_asset_s3", "-Atc", query);
const redis = (...args: string[]) => compose("exec", "-T", "redis", "redis-cli", ...args);

// The first time, it also builds the image.
vi.setConfig({ testTimeout: 600_000 });

beforeAll(async () => {
  // What a clone would have, and what is not committed yet.
  const args = ["ls-files", "--cached", "--others", "--exclude-standard"];
  const { stdout } = await promisify(execFile)("git", args);
  await Promise.all(
    stdout
      .trim()
      .split("\n")
      .map((file) => cp(file, join(folder, file))),
  );
});

afterAll(async () => {
  await make("reset").finally(() => rm(folder, { recursive: true }));
}, 60_000);

test("make up says how to create the .env when it is missing", async () => {
  await expect(make("up")).rejects.toMatchObject({
    stderr: expect.stringContaining("cp .env.example .env"),
  });
});

test("make up says which port is in use, and where to change it", async () => {
  const example = await readFile(join(folder, ".env.example"), "utf8");
  const env = example.replace(/^PORT=.*/m, `PORT=${port}`);
  const name = `COMPOSE_PROJECT_NAME=cloud-asset-s3-test-${port}\n`;
  await writeFile(join(folder, ".env"), env + name);

  await expect(make("up")).rejects.toMatchObject({
    stderr: expect.stringMatching(new RegExp(`Port ${port} is already in use.*\\.env`)),
  });
});

test("make up starts everything", async () => {
  await release();

  await make("up");

  expect(await callApi()).toContain("NOT_FOUND");
  const services = await compose("ps", "--all", "--format={{.Service}} {{.State}} {{.ExitCode}}");
  expect(services.split("\n").sort()).toEqual([
    "api running 0",
    "image-worker running 0",
    "migrate exited 0",
    "postgres running 0",
    "redis running 0",
    "scheduler running 0",
    "video-worker running 0",
  ]);
});

test("the tests also run inside, with the database of the environment", async () => {
  await compose("exec", "-T", "api", "pnpm", "test");
});

test("a job survives a restart of all the containers, and it is done once", async () => {
  const addJob = `
    import { Queue } from "bullmq";
    const queue = new Queue("test", { connection: { url: process.env.REDIS_URL } });
    await queue.add("test", { assetId: "one" }, { jobId: "one" });
    await queue.close();
  `;
  await compose("exec", "-T", "api", "node", "--input-type=module", "--eval", addJob);

  await compose("restart");

  const worker = ["node", "--import", "tsx", "tests/fixtures/queue-worker.ts", "worker", "test"];
  await compose("exec", "--detach", "api", ...worker);
  await vi.waitFor(async () => expect(await redis("ZCARD", "bull:test:completed")).toBe("1"), {
    timeout: 20_000,
  });
  // How many times it was started.
  expect(await redis("HGET", "bull:test:one", "ats")).toBe("1");
});

test("a change is there as soon as it is saved", async () => {
  const path = join(folder, "src/app.ts");
  const code = await readFile(path, "utf8");

  await writeFile(path, code.replace("Ruta no encontrada", "Recién cambiado"));

  await vi.waitFor(async () => expect(await callApi()).toContain("Recién cambiado"), {
    timeout: 10_000,
  });
});

test("make logs only shows the service that it was asked for", async () => {
  // It keeps waiting for more, so it has to be stopped.
  const { stdout } = await promisify(execFile)("make", ["logs", "api"], {
    cwd: folder,
    timeout: 3_000,
  }).catch((error) => error);

  expect(stdout).toContain("API listening");
  expect(new Set(stdout.match(/^[\w-]+(?= +\|)/gm))).toEqual(new Set(["api-1"]));
});

test("the log of PostgreSQL does not show the rows that it rejects", async () => {
  await sql("CREATE TABLE files AS SELECT 'ana.jpg' AS name");
  await sql("CREATE UNIQUE INDEX files_name ON files (name)");
  await expect(sql("INSERT INTO files SELECT * FROM files")).rejects.toThrow("ana.jpg");

  const log = await compose("logs", "postgres");
  expect(log).toContain('violates unique constraint "files_name"');
  expect(log).not.toContain("ana.jpg");
});

test("when a log is full, its oldest part is deleted", async () => {
  // It is too long to read it whole here.
  const count = async (text: string) =>
    Number(await run("sh", "-c", `docker compose logs scheduler | grep -c '${text}' || true`));
  expect(await count("Started")).toBeGreaterThan(0);

  // 40 MB, as if the program had logged them.
  const lines = "yes $(head -c 1000 /dev/zero | tr '\\0' x) | head -n 40000";
  const flood = `(${lines}; echo The newest) > /proc/1/fd/1`;
  await compose("exec", "-T", "scheduler", "sh", "-c", flood);

  expect(await count("The newest")).toBe(1);
  expect(await count("Started")).toBe(0);
});

test("the programs can finish what is in progress when Docker stops them", async () => {
  const programs = ["api", "image-worker", "scheduler", "video-worker"];

  await compose("stop", ...programs);

  // Without the "exec" of "pnpm run dev", pnpm ends before them, with 143.
  const codes = await compose("ps", "--all", "--format={{.Service}} {{.ExitCode}}", ...programs);
  expect(codes.split("\n").sort()).toEqual(programs.map((name) => `${name} 0`));
});

test("the data survives make down, but not make reset", async () => {
  await sql("CREATE TABLE kept ()");
  await redis("SET", "kept", "yes");

  await make("down");
  await make("up");

  expect(await sql("SELECT to_regclass('kept')")).toBe("kept");
  expect(await redis("GET", "kept")).toBe("yes");

  await make("reset");
  await make("up");

  expect(await sql("SELECT to_regclass('kept')")).toBe("");
  expect(await redis("GET", "kept")).toBe("");
});
