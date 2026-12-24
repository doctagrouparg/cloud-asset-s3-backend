import { runUntilStopped } from "../shared/shutdown.js";

// It has no work yet: there are no scheduled tasks.
runUntilStopped();
console.info("scheduler started");
