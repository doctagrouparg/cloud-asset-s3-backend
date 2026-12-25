import { runWorkers } from "../lib/queues.js";

// It has no work yet: there is no queue to take it from.
await runWorkers("image-worker", () => []);
