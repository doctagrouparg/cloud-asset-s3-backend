import { runWorkers } from "../lib/queues.js";

// It has no work yet: there are no scheduled tasks.
await runWorkers("scheduler", () => []);
