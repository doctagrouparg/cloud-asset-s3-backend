import { runUntilStopped } from "../shared/shutdown.js";

// It has no work yet: there is no queue to take it from.
runUntilStopped();
console.info("image-worker started");
