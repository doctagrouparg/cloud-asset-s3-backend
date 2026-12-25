import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "bullmq";
import { runWorkers } from "../../src/lib/queues.js";

// Runs like the real workers, but its queue is only for the tests.
const [, , queue = "", jobMs = "0", lockMs = "30000"] = process.argv;

await runWorkers("queue-worker", (connection) => [
  new Worker(
    queue,
    async (job) => {
      console.info(`Took ${job.id}`);
      await sleep(Number(jobMs));
      console.info(`Finished ${job.id}`);
    },
    // What BullMQ waits before it gives the job of a dead worker to another one.
    { connection, lockDuration: Number(lockMs), stalledInterval: Number(lockMs) },
  ),
]);
