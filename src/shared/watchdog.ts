import { workerData } from "node:worker_threads";
import { logger } from "./logger.js";

// It runs in a thread of its own, which goes on when the program is stuck. shutdown.ts starts it.
const { beats, limitMs, requestId } = workerData as {
  beats: Int32Array;
  limitMs: number;
  requestId: string;
};

let last = 0;
while (Atomics.wait(beats, 0, last, limitMs) !== "timed-out") last = Atomics.load(beats, 0);

const time = `${limitMs / 1000} seconds`;
logger.fatal({ requestId }, `Stuck for ${time}: it ends, so that Docker starts it again`);
// Without this second, the line can be lost. In a thread, process.exit() only ends the thread.
setTimeout(() => process.kill(process.pid, "SIGKILL"), 1_000);
