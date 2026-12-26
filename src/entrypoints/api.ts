import { z } from "zod";
import { createApp, createRoutes } from "../app.js";
import { env } from "../config/env.js";
import { platformLimitsSchema } from "../config/platform-limits.js";
import { readEnv } from "../config/read-env.js";
import { prisma } from "../lib/prisma.js";
import { redis } from "../lib/redis.js";
import { logger } from "../shared/logger.js";
import { runUntilStopped } from "../shared/shutdown.js";
import { createStoppableServer } from "../shared/stoppable-server.js";

// In the servers only this program has them, so they are not in env.ts, which the others use.
const { ADMIN_URL, SESSION_SECRET, ENCRYPTION_KEY } = readEnv(
  z.object({
    ADMIN_URL: z.url({ protocol: /^https?$/ }),
    SESSION_SECRET: z.string().min(32),
    ENCRYPTION_KEY: z.hex().length(64),
  }),
);

const routes = createRoutes({
  db: prisma,
  redis,
  adminUrl: ADMIN_URL,
  sessionSecret: SESSION_SECRET,
  appEnv: env.APP_ENV,
  encryptionKey: Buffer.from(ENCRYPTION_KEY, "hex"),
  platformLimits: readEnv(platformLimitsSchema),
});
const { server, stop } = createStoppableServer(createApp(routes));

server.listen(env.PORT, () => {
  logger.info(`API listening on port ${env.PORT}`);
});
runUntilStopped(stop);
