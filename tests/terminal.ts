import { spawn } from "node:child_process";
import { once } from "node:events";
import { expect, onTestFinished, vi } from "vitest";

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

// Runs a command in a real terminal, and types each answer when its question appears, like a person.
// It only sees these variables: without them, it sees the ones of this machine.
// It uses "script", which macOS and Linux have, but not the containers of make up.
export async function runInTerminal(
  command: string[],
  answers: [question: string, answer: string][],
  env?: Record<string, string>,
) {
  const script =
    process.platform === "darwin"
      ? ["script", "-q", "/dev/null", ...command]
      : ["script", "-qec", command.map(quote).join(" "), "/dev/null"];
  // "script" does not accept the kind of pipe that Node.js makes, so "cat" gives it another one.
  const child = spawn("sh", ["-c", 'cat | exec "$@"', "sh", ...script], {
    env: env && { PATH: "/usr/bin:/bin", TERM: "xterm", ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  onTestFinished(() => {
    child.kill("SIGKILL");
  });

  let screen = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      screen += chunk;
    });
  }
  const ended = once(child, "close");

  let seen = 0;
  for (const [question, answer] of answers) {
    await vi.waitFor(() => expect(screen.slice(seen)).toContain(question), { timeout: 10_000 });
    seen = screen.length;
    child.stdin.write(answer);
  }
  child.stdin.end();

  const [exitCode] = await ended;
  return { exitCode, screen };
}
