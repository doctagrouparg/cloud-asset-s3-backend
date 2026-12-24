import { spawn } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { expect, onTestFinished, test, vi } from "vitest";

const password = "not-a-real-password";
const validEnv = {
  APP_ENV: "local",
  PORT: "3000",
  DATABASE_URL: `postgresql://app:${password}@localhost:5432/cloud_asset_s3`,
};

// Starts the API as its own process, which only sees these variables: neither the ones of this
// machine nor the ones of its .env.
function startApi(env: Record<string, string>, ...nodeOptions: string[]) {
  const api = spawn(
    process.execPath,
    [...nodeOptions, "--import", "tsx", "src/entrypoints/api.ts"],
    { env, stdio: ["ignore", "pipe", "pipe"] },
  );
  onTestFinished(() => {
    api.kill();
  });

  const result = { api, output: "" };
  for (const stream of [api.stdout, api.stderr]) {
    stream.on("data", (chunk) => {
      result.output += chunk;
    });
  }
  return result;
}

async function failToStart(env: Record<string, string>) {
  const result = startApi(env);
  const [exitCode] = await once(result.api, "close");

  expect(exitCode, result.output).toBe(1);
  return result.output;
}

// Takes a port that nobody is using. The system picks it.
async function takePort() {
  const server = createServer().listen(0);
  await once(server, "listening");
  return { server, port: String((server.address() as AddressInfo).port) };
}

test("starts with the values of .env.example, and listens on PORT", async () => {
  const { server, port } = await takePort();
  server.close();
  await once(server, "close");

  // A variable of the process wins over the one of the file.
  startApi({ PORT: port }, "--env-file=.env.example");

  // It has no routes yet, so any answer means that it is listening.
  await vi.waitFor(() => fetch(`http://localhost:${port}`), { timeout: 4_000 });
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

test("only accepts a deployed environment with NODE_ENV=production", async () => {
  const output = await failToStart({ ...validEnv, APP_ENV: "develop" });

  expect(output).toContain("NODE_ENV");
});

test("does not say that it is listening when the port is in use", async () => {
  const { server, port } = await takePort();
  onTestFinished(() => {
    server.close();
  });

  const output = await failToStart({ ...validEnv, PORT: port });

  expect(output).toMatch(new RegExp(`EADDRINUSE.*${port}`));
  expect(output).not.toContain("listening on");
});
