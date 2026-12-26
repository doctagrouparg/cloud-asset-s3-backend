import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, inject, onTestFinished, test, vi } from "vitest";
import { runInTerminal } from "./terminal.js";

// Builds the image and tries it with Docker, so "pnpm test" does not run it: pnpm run test:image.
const image = "cloud-asset-s3-backend:test";
const version = "develop-abc1234-1";
const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

const docker = async (...args: string[]) =>
  (await promisify(execFile)("docker", args)).stdout.trim();
const runInside = (command: string, ...args: string[]) =>
  docker("run", "--rm", "--entrypoint", command, image, ...args);

vi.setConfig({ testTimeout: 30_000 });

beforeAll(async () => {
  const options = ["--progress", "plain", "--build-arg", `APP_VERSION=${version}`];
  await docker("build", ...options, "--tag", image, ".");
}, 600_000);

afterAll(async () => {
  await docker("image", "rm", "--force", image);
});

// What a program needs to start, next to the PostgreSQL and the Redis of the tests.
const options = () => {
  const env = {
    APP_ENV: "develop",
    PORT: "3000",
    DATABASE_URL: "postgresql://app:local@postgres:5432/cloud_asset_s3",
    REDIS_URL: "redis://redis:6379",
    TEMP_DIR: "/var/tmp",
    ADMIN_URL: "https://admin.ejemplo.test",
    SESSION_SECRET: "develop".repeat(5),
    ENCRYPTION_KEY: "0".repeat(64),
  };
  const variables = Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
  return ["--network", `${inject("network")}`, "--volume", "/var/tmp", ...variables];
};

// Starts a program like the servers do, and waits until Docker says that it is healthy.
async function runProgram(name: string, healthCheck: string) {
  const health = ["--health-cmd", healthCheck, "--health-interval", "1s"];
  const container = await docker("run", "--detach", ...options(), ...health, image, name);
  onTestFinished(async () => {
    await docker("rm", "--force", "--volumes", container);
  });

  const inspect = (format: string) => docker("inspect", "--format", format, container);
  await vi.waitFor(async () => expect(await inspect("{{.State.Health.Status}}")).toBe("healthy"), {
    timeout: 15_000,
  });
  return { container, inspect };
}

const askApi = "wget -qO /dev/null http://localhost:3000/ready";

test.each([
  ["api", askApi],
  ["image-worker", "node dist/healthcheck.js image-worker"],
  ["video-worker", "node dist/healthcheck.js video-worker"],
  ["scheduler", "node dist/healthcheck.js scheduler"],
])("%s is healthy without privileges, and ends well when Docker stops it", async (name, check) => {
  const { container, inspect } = await runProgram(name, check);

  const [line] = (await docker("logs", container)).split("\n");
  expect(JSON.parse(`${line}`)).toMatchObject({ service: name, version });
  expect(await docker("exec", container, "id", "-u")).not.toBe("0");

  await docker("stop", container);
  // If it had ignored the signal, Docker would have killed it, with 137.
  expect(await inspect("{{.State.ExitCode}}")).toBe("0");
});

test("a program can kill itself, as it does when it is stuck, and its container ends", async () => {
  const { container } = await runProgram("api", askApi);

  await docker("exec", container, "pkill", "-KILL", "node");

  expect(await docker("wait", container)).toBe("137");
});

test("migrate has everything that it needs, and only misses the database", async () => {
  const url = "postgresql://owner:not-real@localhost:5432/app";
  // Without a network, it cannot download anything either.
  const options = ["--rm", "--network", "none", "--env", `DATABASE_OWNER_URL=${url}`];

  await expect(docker("run", ...options, image, "migrate")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining("ECONNREFUSED"),
  });
});

test("create-admin creates the first SUPER_ADMIN, once migrate made the tables", async () => {
  const url = "postgresql://owner:local@postgres:5432/cloud_asset_s3";
  await docker("run", "--rm", ...options(), "--env", `DATABASE_OWNER_URL=${url}`, image, "migrate");

  const { exitCode, screen } = await runInTerminal(
    ["docker", "run", "--rm", "-it", ...options(), image, "create-admin", "admin@ejemplo.test"],
    [
      ["Nombre: ", "Ana\r"],
      ["Contraseña: ", "una-buena-clave\r"],
      ["Otra vez: ", "una-buena-clave\r"],
    ],
  );

  expect(exitCode, screen).toBe(0);
  expect(screen).toContain("admin@ejemplo.test ya es SUPER_ADMIN");
  expect(screen).not.toContain("una-buena-clave");
});

test("rejects a program that does not exist, and says which ones do", async () => {
  await expect(docker("run", "--rm", image, "image-wroker")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining(
      "api, image-worker, video-worker, scheduler, migrate, create-admin",
    ),
  });
});

test("has the version of Node.js of package.json", async () => {
  expect(await runInside("node", "--version")).toBe(`v${manifest.engines.node}`);
});

test("only has what the programs need", async () => {
  expect((await runInside("ls", "-A", "/app")).split("\n")).toEqual([
    "dist",
    "node_modules",
    "package.json",
    "prisma",
  ]);
  expect(await runInside("find", "/app", "-name", ".env*")).toBe("");
  expect(await runInside("find", "/app/dist", "-name", "*.test.*")).toBe("");
  expect(await runInside("find", "/app/dist", "-name", "examples*")).toBe("");

  const installed = (await runInside("ls", "/app/node_modules/.pnpm")).split("\n");
  for (const name of Object.keys(manifest.devDependencies)) {
    // The dependencies of the programs also bring packages of types.
    if (name.startsWith("@types/")) continue;
    const prefix = `${name.replace("/", "+")}@`;
    expect(installed.filter((folder) => folder.startsWith(prefix))).toEqual([]);
  }
});
