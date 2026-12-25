import type { AddressInfo } from "node:net";
import { logger } from "../../src/shared/logger.js";
import { runUntilStopped } from "../../src/shared/shutdown.js";
import { createStoppableServer } from "../../src/shared/stoppable-server.js";

// Stops like the API, but it answers after a while in /slow and never in any other route, and it
// has less time to finish.
const { server, stop } = createStoppableServer((request, response) => {
  if (request.url === "/slow") setTimeout(() => response.end("done"), 500);
  logger.info(`Received ${request.url}`);
});

server.listen(0, () => {
  logger.info(`Listening on port ${(server.address() as AddressInfo).port}`);
});
runUntilStopped(stop, 1_500);
