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
  };
  const variables = Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
  return ["--network", `${inject("network")}`, ...variables];
};

test.each([
  ["api", "API listening"],
  ["image-worker", "Started"],
  ["video-worker", "Started"],
  ["scheduler", "Started"],
])("%s runs without privileges, and ends well when Docker stops it", async (name, started) => {
  const container = await docker("run", "--detach", ...options(), image, name);
  onTestFinished(async () => {
    await docker("rm", "--force", container);
  });
  await vi.waitFor(async () => expect(await docker("logs", container)).toContain(started), {
    timeout: 10_000,
  });

  const [line] = (await docker("logs", container)).split("\n");
  expect(JSON.parse(`${line}`)).toMatchObject({ service: name, version });
  expect(await docker("exec", container, "id", "-u")).not.toBe("0");

  await docker("stop", container);
  // If it had ignored the signal, Docker would have killed it, with 137.
  expect(await docker("inspect", "--format", "{{.State.ExitCode}}", container)).toBe("0");
});

test("migrate has everything that it needs, and only misses the database", async () => {
  const url = "postgresql://owner:not-real@localhost:5432/app";
  // Without a network, it cannot download anything either.
  const options = ["--rm", "--network", "none", "--env", `DATABASE_OWNER_URL=${url}`];

  await expect(docker("run", ...options, image, "migrate")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining("Can't reach database server"),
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
    "prisma.config.ts",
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
