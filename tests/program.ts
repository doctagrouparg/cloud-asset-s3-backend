import { spawn } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { expect, inject, onTestFinished } from "vitest";

// What the programs need to start, with the PostgreSQL and the Redis of the tests.
export const localEnv = () => ({
  APP_ENV: "local",
  PORT: "3000",
  DATABASE_URL: inject("database").appUrl,
  REDIS_URL: inject("redisUrl"),
});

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
    isRunning: () => child.exitCode === null && child.signalCode === null,
    kill: (signal: NodeJS.Signals) => child.kill(signal),
    // Waits until it ends, and checks how.
    async endsWith(exitCode: number) {
      const [code, signal] = await ended;
      expect(signal ?? code, program.output).toBe(exitCode);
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
