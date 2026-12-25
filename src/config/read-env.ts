import { z } from "zod";
import { logger } from "../shared/logger.js";

export const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

// If a variable is missing or is not valid, the program ends and says which one.
export const readEnv = <Schema extends z.ZodType>(schema: Schema) => {
  const result = schema.safeParse(process.env);

  if (!result.success) {
    // These messages name each variable and what it expects, never the value that it has.
    logger.fatal(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
    process.exit(1);
  }

  return result.data;
};
