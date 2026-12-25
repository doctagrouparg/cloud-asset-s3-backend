import { z } from "zod";
import { postgresUrl, readEnv } from "./read-env.js";

export const env = readEnv(
  z
    .object({
      APP_ENV: z.enum(["local", "develop", "staging", "production"]),
      NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
      PORT: z.coerce.number().int().min(1).max(65535),
      DATABASE_URL: postgresUrl,
      REDIS_URL: z.url({ protocol: /^rediss?$/ }),
      TEMP_DIR: z.string().startsWith("/"),
    })
    .refine(({ APP_ENV, NODE_ENV }) => APP_ENV === "local" || NODE_ENV === "production", {
      path: ["NODE_ENV"],
      error: 'Invalid option: expected "production" when APP_ENV is not "local"',
    }),
);
