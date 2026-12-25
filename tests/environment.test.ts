import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { hashPassword } from "../src/modules/users/passwords.js";
import { takePort } from "./program.js";

// Starts the environment to develop with Docker, so "pnpm test" does not run it: pnpm run
// test:environment. It is a copy with its own name and ports, so the one in use is not touched.
const root = await mkdtemp(join(tmpdir(), "cloud-asset-s3-"));
const folder = join(root, "cloud-asset-s3-backend");
const { port, release } = await takePort();
const dashboardPort = await takePort();
const mediaPort = await takePort();

const run = async (command: string, ...args: string[]) =>
  (await promisify(execFile)(command, args, { cwd: folder })).stdout.trim();
const make = (...args: string[]) => run("make", ...args);
const compose = (...args: string[]) => run("docker", "compose", ...args);

const read = async (address: string) => (await fetch(address)).text();
const callApi = () => read(`http://localhost:${port}/api/v1`);
const sql = (query: string) =>
  compose("exec", "-T", "postgres", "psql", "-U", "owner", "-d", "cloud_asset_s3", "-Atc", query);
const redis = (...args: string[]) => compose("exec", "-T", "redis", "redis-cli", ...args);

// Uploads or reads a file of the storage, with the keys of .env.example, and returns the status.
const storage = (file: string, ...options: string[]) =>
  run(
    ...["curl", "--silent", "--output", "/dev/null", "--write-out", "%{http_code}"],
    ...["--aws-sigv4", "aws:amz:auto:s3", "--user", "local:local", ...options],
    `http://media.localhost:${mediaPort.port}/cdn-cgi/local/r2/s3/cloud-asset-s3-local/${file}`,
  );

// The first time, it also builds the image.
vi.setConfig({ testTimeout: 600_000 });

// Copies what a clone would have, and what is not committed yet.
async function copy(from: string, to: string) {
  const args = ["ls-files", "--cached", "--others", "--exclude-standard"];
  const { stdout } = await promisify(execFile)("git", args, { cwd: from });
  const files = stdout.trim().split("\n");
  await Promise.all(files.map((file) => cp(join(from, file), join(to, file))));
}

beforeAll(() => copy(".", folder));

afterAll(async () => {
  await make("reset").finally(() => rm(root, { recursive: true }));
}, 60_000);

test("make up says how to create the .env when it is missing", async () => {
  await expect(make("up")).rejects.toMatchObject({
    stderr: expect.stringContaining("cp .env.example .env"),
  });
});

test("make up says which port is in use, and where to change it", async () => {
  const example = await readFile(join(folder, ".env.example"), "utf8");
  const env = example
    .replace(/^PORT=.*/m, `PORT=${port}`)
    .replace(/^DASHBOARD_PORT=.*/m, `DASHBOARD_PORT=${dashboardPort.port}`)
    .replace(/^MEDIA_PORT=.*/m, `MEDIA_PORT=${mediaPort.port}`);
  const name = `COMPOSE_PROJECT_NAME=cloud-asset-s3-test-${port}\n`;
  await writeFile(join(folder, ".env"), env + name);

  await expect(make("up")).rejects.toMatchObject({
    stderr: expect.stringMatching(new RegExp(`Port ${port} is already in use.*\\.env`)),
  });
});

test("make up starts everything, and says that the dashboard is missing", async () => {
  await release();
  await mediaPort.release();

  expect(await make("up")).toContain("clone cloud-asset-s3-frontend next to this folder");

  expect(await callApi()).toContain("NOT_FOUND");
  const services = await compose("ps", "--all", "--format={{.Service}} {{.ExitCode}} {{.Health}}");
  expect(services.split("\n").map((line) => line.trim())).toEqual([
    "api 0 healthy",
    "gate 0 healthy",
    "image-worker 0 healthy",
    "migrate 0",
    "postgres 0 healthy",
    "redis 0 healthy",
    "scheduler 0 healthy",
    "video-worker 0 healthy",
  ]);
});

test("the workers can read and delete what the API leaves in the temporary area", async () => {
  await compose("exec", "-T", "api", "sh", "-c", "echo photo > $TEMP_DIR/asset-1");

  for (const name of ["image-worker", "video-worker", "scheduler"]) {
    expect(await compose("exec", "-T", name, "sh", "-c", "cat $TEMP_DIR/asset-1")).toBe("photo");
  }
  await compose("exec", "-T", "image-worker", "sh", "-c", "rm $TEMP_DIR/asset-1");
});

test("the tests also run inside, with the database of the environment", async () => {
  await compose("exec", "-T", "api", "pnpm", "test");
});

test("the delivery gate answers at MEDIA_URL, and the programs reach its bucket", async () => {
  const mediaUrl = await compose("exec", "-T", "api", "printenv", "MEDIA_URL");
  expect((await fetch(`${mediaUrl}/access/projects/1.json`)).status).toBe(404);

  const ask = `
    const { R2_ENDPOINT, R2_BUCKET } = process.env;
    for (const bucket of [R2_BUCKET, "other"]) {
      console.log(await (await fetch(R2_ENDPOINT + "/" + bucket)).text());
    }
  `;
  const inside = ["exec", "-T", "image-worker", "node", "--input-type=module", "--eval", ask];
  const answers = await compose(...inside);
  // The first one exists, and only the signature is missing.
  expect(answers).toMatch(/<Message>Authorization<[\s\S]*<Code>NoSuchBucket</);
});

test("the storage rejects another key", async () => {
  expect(await storage("one.webp", "--upload-file", "README.md", "--user", "local:other")).toBe(
    "403",
  );
  expect(await storage("one.webp")).toBe("404");
});

test("the delivery gate and its storage work without a network", async () => {
  const container = await compose("ps", "--quiet", "gate");
  const options = ["--rm", "--network", "none", "--volumes-from", container];

  // Its own tests, which upload a file and read it.
  await run("docker", "run", ...options, "cloud-asset-s3-gate:development", "pnpm", "test");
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

test("a change in the delivery gate is there as soon as it is saved", async () => {
  const path = join(folder, "gate/src/index.ts");
  const code = await readFile(path, "utf8");

  await writeFile(path, code.replace("Not Found", "Recién cambiado"));

  await vi.waitFor(
    async () => expect(await read(`http://localhost:${mediaPort.port}`)).toBe("Recién cambiado"),
    { timeout: 10_000 },
  );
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
  expect(await storage("kept.webp", "--upload-file", "README.md")).toBe("200");

  await make("down");
  await make("up");

  expect(await sql("SELECT to_regclass('kept')")).toBe("kept");
  expect(await redis("GET", "kept")).toBe("yes");
  expect(await storage("kept.webp")).toBe("200");

  await make("reset");
  await make("up");

  expect(await sql("SELECT to_regclass('kept')")).toBe("");
  expect(await redis("GET", "kept")).toBe("");
  expect(await storage("kept.webp")).toBe("404");
});

// It is in another repository. If it is not next to this one, these are skipped.
const dashboardCode = "../cloud-asset-s3-frontend";

describe.runIf(existsSync(dashboardCode))("with the dashboard next to this folder", () => {
  const dashboardFolder = join(root, "cloud-asset-s3-frontend");
  const host = `admin.localhost:${dashboardPort.port}`;
  const canReach = (service: string, address: string, port: string) =>
    compose("exec", "-T", service, "nc", "-z", "-w", "2", address, port).then(
      () => true,
      () => false,
    );

  beforeAll(() => copy(dashboardCode, dashboardFolder));

  test("make up says when its port is in use, and where to change it", async () => {
    await expect(make("up")).rejects.toMatchObject({
      stderr: expect.stringContaining("change DASHBOARD_PORT in .env"),
    });
  });

  test("make up also starts it, and the API answers in the same address", async () => {
    await dashboardPort.release();

    expect(await make("up")).toContain(`The dashboard answers at http://${host}`);

    expect(await read(`http://${host}`)).toContain("cloud-asset-s3");
    expect(await read(`http://${host}/api/v1/no-existe`)).toContain("NOT_FOUND");
  });

  test("the API knows who signs in, even if the request says that it is another one", async () => {
    const password = "una-buena-clave";
    await sql(`
      INSERT INTO "User" (id, email, name, "passwordHash", role, "updatedAt") VALUES
      (gen_random_uuid(), 'ana@ejemplo.test', 'Ana', '${await hashPassword(password)}', 'SUPER_ADMIN', now())
    `);

    const { status } = await fetch(`http://${host}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // The browser writes this one.
        Origin: `http://${host}`,
        "X-Forwarded-For": "203.0.113.7",
      },
      body: JSON.stringify({ email: "ana@ejemplo.test", password }),
    });

    expect(status).toBe(200);
    const ip = await sql('SELECT ip FROM "Session"');
    expect(isIP(ip)).not.toBe(0);
    expect(ip).not.toBe("203.0.113.7");
  });

  test("a change is there as soon as it is saved", async () => {
    // Where the browser waits for it, so that nobody has to load the page again.
    const socket = new WebSocket(`ws://${host}/_next/hmr`);
    await vi.waitFor(() => expect(socket.readyState).toBe(WebSocket.OPEN), { timeout: 10_000 });
    socket.close();

    const page = 'export default () => "Recién cambiado";';
    await writeFile(join(dashboardFolder, "app/page.tsx"), page);

    await vi.waitFor(
      async () => expect(await read(`http://${host}`)).toContain("Recién cambiado"),
      { timeout: 10_000 },
    );
  });

  test("it reaches the API", async () => {
    expect(await canReach("dashboard", "api", "3000")).toBe(true);
  });

  test.for([
    ["postgres", "5432"],
    ["redis", "6379"],
  ] as const)(
    "it does not reach %s, neither by its name nor by its IP address",
    async ([name, port]) => {
      const hosts = await compose("exec", "-T", "api", "getent", "hosts", name);
      const address = hosts.split(" ")[0] ?? "";

      expect(await canReach("api", address, port)).toBe(true);
      expect(await canReach("dashboard", address, port)).toBe(false);
      expect(await canReach("dashboard", name, port)).toBe(false);
    },
  );

  test("without the API it still opens, and what asks for the API does not wait", async () => {
    await compose("stop", "api");

    expect((await fetch(`http://${host}`)).status).toBe(200);
    const signal = AbortSignal.timeout(5_000);
    const { status } = await fetch(`http://${host}/api/v1`, { signal });
    expect([502, 504]).toContain(status);
  });

  test("make down also stops it, even if its folder is not there any more", async () => {
    // As if it was missing. If it is really moved, Docker for Mac never lets anybody delete it.
    await make("down", "dashboard=");

    expect(await compose("ps", "--all", "--quiet")).toBe("");
  });
});
