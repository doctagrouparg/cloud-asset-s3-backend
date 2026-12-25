import { logger } from "./logger.js";

const signals = ["SIGTERM", "SIGINT"] as const;

// Keeps the program running until Docker or Ctrl+C ask it to end. Then it waits for "stop", which
// finishes what is in progress. If that takes longer than the timeout, the program ends anyway.
export const runUntilStopped = (stop = async () => {}, timeoutMs = 30_000) => {
  // Without this, a program that is not waiting for anything ends on its own.
  setInterval(() => {}, 60_000);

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
