import { logger } from "./logger.js";

const levels = { debug: "info", log: "info", info: "info", warn: "warn", error: "error" } as const;

// What does not use the logger has to end in it too. If not, it would not be a JSON and nobody
// would hide its secrets.
export function logStrayOutput() {
  // The errors that nobody catches. The program cannot go on after one of them.
  process.on("uncaughtException", (error) => {
    logger.fatal(error);
    process.exit(1);
  });

  // The warnings of Node.js. Without the first line, it would also print them, as errors.
  process.removeAllListeners("warning");
  process.on("warning", (warning) => logger.warn(warning));

  // What the libraries print. Express does it with the errors that it cannot send.
  for (const [method, level] of Object.entries(levels)) {
    Object.assign(console, {
      [method]: (...values: unknown[]) => {
        const err = values.find((value) => value instanceof Error);
        const text = values.filter((value) => typeof value === "string").join(" ");
        const others = values.filter((value) => typeof value !== "string" && value !== err);
        logger[level]({ err, ...(others.length > 0 && { others }) }, text || undefined);
      },
    });
  }
}
