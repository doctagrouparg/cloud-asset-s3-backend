import { spawn } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { expect, inject, onTestFinished, vi } from "vitest";

// What the programs need to start, with the PostgreSQL and the Redis of the tests.
export const localEnv = () => ({
  APP_ENV: "local",
  PORT: "3000",
  DATABASE_URL: inject("database").appUrl,
  REDIS_URL: inject("redisUrl"),
  TEMP_DIR: tmpdir(),
  ADMIN_URL: "http://admin.localhost",
  SESSION_SECRET: "local".repeat(8),
  ENCRYPTION_KEY: "0".repeat(64),
});

// What every line of the log has.
const commonFields = {
  time: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
  level: expect.stringMatching(/^(info|warn|error|fatal)$/),
  service: expect.any(String),
  version: expect.any(String),
  requestId: expect.any(String),
};

// Starts a program as its own process, which only sees these variables: neither the ones of this
// machine nor the ones of its .env.
export function start(args: string[], env: Record<string, string> = {}, cwd = ".") {
  const child = spawn(process.execPath, ["--import", "tsx", ...args], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  onTestFinished(() => {
    child.kill("SIGKILL");
  });

  const program = {
    output: "",
    // The lines that it logged. It fails if it printed anything else.
    lines() {
      const lines = program.output.split("\n").slice(0, -1);
      return lines.map((line) => {
        const fields = JSON.parse(line);
        expect(fields).toMatchObject(commonFields);
        return fields;
      });
    },
    // Waits until it logs a line like that, and returns it.
    logs: (isIt: (line: Record<string, unknown>) => boolean) =>
      vi.waitFor(
        () => {
          const line = program.lines().find(isIt);
          expect(line, program.output).toBeDefined();
          return line;
        },
        { timeout: 10_000 },
      ),
    isRunning: () => child.exitCode === null && child.signalCode === null,
    kill: (signal: NodeJS.Signals) => child.kill(signal),
    // Waits until it ends, and checks how: with an exit code, or because of a signal.
    async endsWith(expected: number | NodeJS.Signals) {
      const [code, signal] = await ended;
      expect(signal ?? code, program.output).toBe(expected);
    },
  };
  const ended = once(child, "close");
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      program.output += chunk;
    });
  }
  return program;
}

// Takes a port that nobody is using. The system picks it.
export async function takePort() {
  const server = createServer().listen(0);
  await once(server, "listening");
  const release = async () => {
    server.close();
    await once(server, "close");
  };
  return { port: String((server.address() as AddressInfo).port), release };
}
