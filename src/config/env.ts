import { z } from "zod";

const envSchema = z
  .object({
    APP_ENV: z.enum(["local", "develop", "staging", "production"]),
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  })
  .refine(({ APP_ENV, NODE_ENV }) => APP_ENV === "local" || NODE_ENV === "production", {
    path: ["NODE_ENV"],
    error: 'Invalid option: expected "production" when APP_ENV is not "local"',
  });

const result = envSchema.safeParse(process.env);

if (!result.success) {
  // These messages name each variable and what it expects, never the value that it has.
  console.error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  process.exit(1);
}

export const env = result.data;
