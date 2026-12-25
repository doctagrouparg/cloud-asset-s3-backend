import { randomUUID } from "node:crypto";
import { expect, onTestFinished, test, vi } from "vitest";
import { localEnv, start, takePort } from "./program.js";

vi.setConfig({ testTimeout: 20_000 });

const env = localEnv();
for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
const { createQueue } = await import("../src/lib/queues.js");

const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

async function startApi(queue = "unused") {
  const api = start(["tests/fixtures/logs-api.ts", "api", queue], env);
  const { msg } = await api.logs((line) => `${line.msg}`.includes("listening"));
  const url = `http://localhost:${msg.match(/\d+$/)}`;

  // Returns what the log has with the ID that the client gets.
  const send = async (path: string, init?: RequestInit) => {
    const response = await fetch(url + path, init);
    const requestId = `${response.headers.get("X-Request-Id")}`;
    await api.logs((line) => line.requestId === requestId && line.path !== undefined);
    const lines = api.lines().filter((line) => line.requestId === requestId);
    return { status: response.status, requestId, lines };
  };
  return { api, url, send };
}

const postJson = (body: unknown, headers = {}) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});

function createTestQueue() {
  const name = `test-${randomUUID()}`;
  const queue = createQueue<"assetId">(name);
  onTestFinished(async () => {
    await queue.obliterate({ force: true });
    await queue.close();
  });
  const startWorker = () =>
    start(["tests/fixtures/queue-worker.ts", "image-worker", name], { ...env });
  return { name, queue, startWorker };
}

test.each(["api", "image-worker", "video-worker", "scheduler"])(
  "each line of %s says which service and version it is, and which run",
  async (service) => {
    const { port, release } = await takePort();
    await release();
    const version = "develop-abc1234-1";
    const program = start(["src/main.ts", service], { ...env, PORT: port, APP_VERSION: version });
    await program.logs(({ msg }) => msg === "Started" || msg === `API listening on port ${port}`);
    program.kill("SIGTERM");
    await program.endsWith(0);

    const lines = program.lines();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ service, version, requestId: expect.stringMatching(uuid) });
    expect(lines[1]).toMatchObject({ service, version, requestId: lines[0].requestId });
  },
);

test("the lines of a request and of the job that it adds have the same requestId", async () => {
  const { name, startWorker } = createTestQueue();
  const { send } = await startApi(name);
  const worker = startWorker();

  const { requestId, lines } = await send("/api/v1/jobs", postJson({ name: "test" }));
  await worker.logs(({ msg }) => msg === "Job completed");

  expect(lines).toMatchObject([
    { service: "api", method: "POST", path: "/api/v1/jobs", status: 200, msg: "Request answered" },
  ]);
  const jobLines = worker.lines().filter((line) => line.requestId === requestId);
  expect(jobLines).toMatchObject([
    { service: "image-worker", assetId: "asset-1", queue: name, attempt: 1, msg: "Job started" },
    { service: "image-worker", assetId: "asset-1", msg: "Done" },
    { service: "image-worker", assetId: "asset-1", queue: name, msg: "Job completed" },
  ]);
  expect(new Set(jobLines.map(({ jobId }) => jobId))).toEqual(new Set(["1"]));
});

test("a job that fails says why, and with the ID of its request", async () => {
  const { name, startWorker } = createTestQueue();
  const { send } = await startApi(name);
  const worker = startWorker();

  const { requestId } = await send("/api/v1/jobs", postJson({ name: "fail" }));

  expect(await worker.logs(({ msg }) => msg === "Job failed")).toMatchObject({
    level: "error",
    requestId,
    jobId: "1",
    err: { message: "The job cannot be done", stack: expect.stringContaining("queue-worker.ts") },
  });
});

test("a job that comes from no request, like a scheduled one, has its own ID", async () => {
  const { queue, startWorker } = createTestQueue();
  await queue.upsertJobScheduler("cleaning", { every: 1_000 });
  const worker = startWorker();

  const isEnd = ({ msg }: Record<string, unknown>) => msg === "Job completed";
  await vi.waitFor(() => expect(worker.lines().filter(isEnd).length).toBeGreaterThan(1), {
    timeout: 10_000,
  });

  const [first, second] = worker.lines().filter(isEnd);
  expect(first.requestId).toContain("cleaning");
  expect(first.requestId).toBe(first.jobId);
  expect(second.requestId).toContain("cleaning");
  expect(second.requestId).not.toBe(first.requestId);
});

test("no key, cookie, token, password or name of a file gets to the log", async () => {
  const secrets = {
    key: "cas3_live_not-a-real-one",
    cookie: "not-a-real-session",
    csrf: "not-a-real-csrf",
    password: "not-a-real-password",
    file: "photo of ana.jpg",
    permission: "not-a-real-permission",
    query: "not-a-real-query",
  };
  const { api, send } = await startApi();
  const headers = {
    Authorization: `Bearer ${secrets.key}`,
    Cookie: `__Host-cloud_asset_s3_session=${secrets.cookie}`,
    "X-CSRF-Token": secrets.csrf,
  };
  const body = { originalName: secrets.file, user: { password: secrets.password } };

  const { status, lines } = await send(
    `/api/v1/uploads/${secrets.permission}?q=${secrets.query}`,
    postJson(body, headers),
  );

  expect(status).toBe(500);
  expect(lines).toMatchObject([
    {
      level: "error",
      msg: "Request failed",
      err: { message: expect.stringContaining("Cannot save it") },
    },
    { level: "info", msg: "Request answered", path: "/api/v1/uploads/[hidden]", status: 500 },
  ]);
  for (const secret of Object.values(secrets)) expect(api.output).not.toContain(secret);
});

test("a request with a signed address is logged without its token", async () => {
  const { api, send } = await startApi();

  const { lines } = await send("/s/key.1767225600.1.not-a-real-signature/project/asset/w400.webp");

  expect(lines).toMatchObject([
    { method: "GET", path: "/s/[hidden]/project/asset/w400.webp", status: 404 },
  ]);
  expect(api.output).not.toContain("not-a-real-signature");
});

test("the lines of a request say which project it is about, as soon as it is known", async () => {
  const { send } = await startApi();

  const { lines } = await send("/api/v1/projects/project-1");
  expect(lines).toMatchObject([
    { msg: "Found", projectId: "project-1" },
    { msg: "Request answered", projectId: "project-1" },
  ]);

  const another = await send("/api/v1/nothing");
  expect(another.lines[0]).not.toHaveProperty("projectId");
});

test("a request that nobody waited for is logged too", async () => {
  const { api, url } = await startApi();
  const signal = AbortSignal.timeout(200);

  await expect(fetch(`${url}/api/v1/never`, { signal })).rejects.toThrow();

  const line = await api.logs(({ msg }) => msg === "Request cut");
  expect(line).toMatchObject({ path: "/api/v1/never", ms: expect.any(Number) });
  expect(line).not.toHaveProperty("status");
  // It is the one of the request, and not the one of the program.
  expect(line.requestId).not.toBe(api.lines()[0].requestId);
});

test("what does not use the logger ends in it too", async () => {
  const { api, send } = await startApi();

  const { requestId } = await send("/api/v1/console");
  api.kill("SIGTERM");
  await api.endsWith(0);

  const lines = api.lines().filter(({ msg }) => msg.includes("Printed by"));
  expect(lines).toMatchObject([
    { level: "info", requestId, msg: "Printed by a library", others: [{ password: "[hidden]" }] },
    { level: "error", requestId, msg: "Printed by Express", err: { type: "Error" } },
    { level: "warn", requestId, msg: "Printed by Node.js" },
  ]);
  // Each line only has what is its own.
  expect(lines[1]).not.toHaveProperty("others");
});

test("an error that nobody catches ends the program, and the log says why", async () => {
  const { api, url } = await startApi();

  await expect(fetch(`${url}/api/v1/crash`)).rejects.toThrow();
  await api.endsWith(1);

  const [started, ...rest] = api.lines();
  expect(rest).toMatchObject([
    { level: "fatal", err: { stack: expect.stringContaining("logs-api.ts") } },
  ]);
  // It is the one of the request that caused it, and not the one of the program.
  expect(rest[0].requestId).not.toBe(started.requestId);
});
