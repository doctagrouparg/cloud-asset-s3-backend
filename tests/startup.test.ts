import { expect, onTestFinished, test, vi } from "vitest";
import { localEnv, start, takePort } from "./program.js";

const password = "not-a-real-password";
const validEnv = {
  APP_ENV: "local",
  PORT: "3000",
  DATABASE_URL: `postgresql://app:${password}@localhost:5432/cloud_asset_s3`,
  REDIS_URL: `redis://:${password}@localhost:6379`,
  TEMP_DIR: "/var/tmp",
  ADMIN_URL: "http://admin.localhost",
  SESSION_SECRET: "local".repeat(8),
  ENCRYPTION_KEY: "0".repeat(64),
};

const startApi = (env: Record<string, string>, ...nodeOptions: string[]) =>
  start([...nodeOptions, "src/main.ts", "api"], env);

async function failToStart(env: Record<string, string>) {
  const api = startApi(env);
  await api.endsWith(1);
  const [line, ...others] = api.lines();
  expect(line.level).toBe("fatal");
  expect(others).toEqual([]);
  return line.msg;
}

test("starts with the values of .env.example, and listens on PORT", async () => {
  const { port, release } = await takePort();
  await release();

  // A variable of the process wins over the one of the file. compose.yaml adds ADMIN_URL.
  startApi({ PORT: port, ADMIN_URL: validEnv.ADMIN_URL }, "--env-file=.env.example");

  await vi.waitFor(() => fetch(`http://localhost:${port}/health`), { timeout: 4_000 });
});

test("names the variable that is missing, without showing the value of any other", async () => {
  const { DATABASE_URL: _, ...env } = validEnv;

  const output = await failToStart({ ...env, ANOTHER_SECRET: password });

  expect(output).toContain("DATABASE_URL");
  expect(output).not.toContain("PORT");
  expect(output).not.toContain(password);
});

test("names all the variables that are missing", async () => {
  const output = await failToStart({ PORT: validEnv.PORT });

  expect(output).toContain("APP_ENV");
  expect(output).toContain("DATABASE_URL");
  expect(output).toContain("REDIS_URL");
  expect(output).toContain("TEMP_DIR");
});

test("rejects an unknown APP_ENV, and says which ones are valid", async () => {
  const output = await failToStart({ ...validEnv, APP_ENV: "produccion" });

  expect(output).toContain("APP_ENV");
  for (const valid of ["local", "develop", "staging", "production"]) {
    expect(output).toContain(`"${valid}"`);
  }
});

test("rejects a PORT that is not a number", async () => {
  const output = await failToStart({ ...validEnv, PORT: "abc" });

  expect(output).toMatch(/expected number.*\n.*PORT/);
  expect(output).not.toContain(password);
});

test("rejects a TEMP_DIR that depends on the folder where the program starts", async () => {
  const output = await failToStart({ ...validEnv, TEMP_DIR: "tmp" });

  expect(output).toContain("TEMP_DIR");
});

test("rejects the secrets that are too short, and an ADMIN_URL that is not an address", async () => {
  const output = await failToStart({
    ...validEnv,
    ADMIN_URL: "admin.localhost",
    SESSION_SECRET: password,
    ENCRYPTION_KEY: "0".repeat(32),
  });

  expect(output).toContain("ADMIN_URL");
  expect(output).toContain("SESSION_SECRET");
  expect(output).toContain("ENCRYPTION_KEY");
  expect(output).not.toContain(password);
});

test("rejects a limit of the platform that would not let any file in", async () => {
  const output = await failToStart({ ...validEnv, IMAGE_MAX_BYTES: "0", VIDEO_MAX_SECONDS: "5m" });

  expect(output).toContain("IMAGE_MAX_BYTES");
  expect(output).toContain("VIDEO_MAX_SECONDS");
});

test("only accepts a deployed environment with NODE_ENV=production", async () => {
  const output = await failToStart({ ...validEnv, APP_ENV: "develop" });

  expect(output).toContain("NODE_ENV");
});

test("does not say that it is listening when the port is in use", async () => {
  const { port, release } = await takePort();
  onTestFinished(release);

  const output = await failToStart({ ...localEnv(), PORT: port });

  expect(output).toMatch(new RegExp(`EADDRINUSE.*${port}`));
  expect(output).not.toContain("listening on");
});
