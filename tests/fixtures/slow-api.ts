import type { AddressInfo } from "node:net";
import { logger } from "../../src/shared/logger.js";
import { runUntilStopped } from "../../src/shared/shutdown.js";
import { createStoppableServer } from "../../src/shared/stoppable-server.js";

// Stops like the API, but it answers after a while in /slow, gets stuck in /stuck and never answers
// in any other route. It also has less time to finish, and to be stuck.
const { server, stop } = createStoppableServer((request, response) => {
  logger.info(`Received ${request.url}`);
  if (request.url === "/slow") setTimeout(() => response.end("done"), 500);
  while (request.url === "/stuck");
});

server.listen(0, () => {
  logger.info(`Listening on port ${(server.address() as AddressInfo).port}`);
});
runUntilStopped(stop, 1_500, 3_000);
