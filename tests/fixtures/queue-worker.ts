import { setTimeout as sleep } from "node:timers/promises";
import { createWorker, runWorkers } from "../../src/lib/queues.js";
import { logger } from "../../src/shared/logger.js";

// Runs like the real workers, but its queue is only for the tests. The first argument is the name
// of the program, like in src/main.ts.
const [, , , queue = "", jobMs = "0", lockMs = "30000"] = process.argv;

await runWorkers(() => [
  createWorker(
    queue,
    async (job) => {
      await sleep(Number(jobMs));
      if (job.name === "fail") throw new Error("The job cannot be done");
      logger.info("Done");
    },
    // What BullMQ waits before it gives the job of a dead worker to another one.
    { lockDuration: Number(lockMs), stalledInterval: Number(lockMs) },
  ),
]);
