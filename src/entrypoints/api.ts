import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { logger } from "../shared/logger.js";
import { runUntilStopped } from "../shared/shutdown.js";
import { createStoppableServer } from "../shared/stoppable-server.js";

const { server, stop } = createStoppableServer(createApp());

server.listen(env.PORT, () => {
  logger.info(`API listening on port ${env.PORT}`);
});
runUntilStopped(stop);
