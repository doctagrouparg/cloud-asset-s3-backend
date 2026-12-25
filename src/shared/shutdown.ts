import { Worker } from "node:worker_threads";
import { env } from "../config/env.js";
import { currentIds, logger, service } from "./logger.js";

const signals = ["SIGTERM", "SIGINT"] as const;

// Docker starts again a program that ended, but not one that is stuck. So a thread waits for the
// beats of the program, and ends it when they stop.
const endIfStuck = (limitMs: number) => {
  const beats = new Int32Array(new SharedArrayBuffer(4));
  setInterval(() => {
    Atomics.add(beats, 0, 1);
    Atomics.notify(beats, 0);
  }, 1_000);

  const { requestId } = currentIds();
  new Worker(new URL("./watchdog.js", import.meta.url), {
    workerData: { beats, limitMs, requestId },
    argv: [service],
  });
};

// Keeps the program running until Docker or Ctrl+C ask it to end. Then it waits for "stop", which
// finishes what is in progress. If that takes longer than the timeout, the program ends anyway.
export const runUntilStopped = (
  stop = async () => {},
  timeoutMs = 30_000,
  stuckMs = 3 * 60_000,
) => {
  // Without this, a program that is not waiting for anything ends on its own.
  setInterval(() => {}, 60_000);
  // While developing, a program that waits in a breakpoint looks stuck too.
  if (env.APP_ENV !== "local") endIfStuck(stuckMs);

  const shutDown = async (signal: NodeJS.Signals) => {
    // From here on, another Ctrl+C ends the program at once.
    for (const name of signals) process.off(name, shutDown);

    logger.info(`${signal} received: finishing what is in progress`);
    setTimeout(() => {
      logger.error(`Something was still in progress after ${timeoutMs / 1000} seconds: it was cut`);
      process.exit(1);
    }, timeoutMs);

    await stop();
    process.exit(0);
  };

  for (const name of signals) process.on(name, shutDown);
};
