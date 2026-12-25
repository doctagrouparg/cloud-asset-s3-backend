import { hasHeartbeat } from "./lib/heartbeat.js";
import { logger } from "./shared/logger.js";

// What Docker runs to know if a worker or the scheduler is fine. After it goes the name of the
// program, like in main.ts.
const isFine = await hasHeartbeat();
if (!isFine) logger.error("No heartbeat in the last 3 minutes");
process.exit(isFine ? 0 : 1);
