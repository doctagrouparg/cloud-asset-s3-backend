import { createApp, createRoutes } from "../app.js";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { logger } from "../shared/logger.js";
import { runUntilStopped } from "../shared/shutdown.js";
import { createStoppableServer } from "../shared/stoppable-server.js";

const { server, stop } = createStoppableServer(createApp(createRoutes({ db: prisma })));

server.listen(env.PORT, () => {
  logger.info(`API listening on port ${env.PORT}`);
});
runUntilStopped(stop);
