import { logger } from "./shared/logger.js";
import { logStrayOutput } from "./shared/stray-output.js";

// Starts one of the programs, by its name. All of them are in the same image.
const programs = ["api", "image-worker", "video-worker", "scheduler", "migrate"];
const [, , name = ""] = process.argv;

logStrayOutput();

if (!programs.includes(name)) {
  logger.fatal(`Unknown program "${name}". The programs are: ${programs.join(", ")}`);
  process.exit(1);
}

await import(`./entrypoints/${name}.js`);
