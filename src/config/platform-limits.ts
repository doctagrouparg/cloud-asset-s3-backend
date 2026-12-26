import { z } from "zod";
import { MB } from "../shared/bytes.js";

const limit = z.coerce.number().int().min(1);

// The most that a file can have, in every project. Each one can ask for less.
export const platformLimitsSchema = z
  .object({
    IMAGE_MAX_BYTES: limit.default(25 * MB),
    VIDEO_MAX_BYTES: limit.default(200 * MB),
    VIDEO_MAX_SECONDS: limit.default(5 * 60),
  })
  .transform((env) => ({
    imageMaxBytes: env.IMAGE_MAX_BYTES,
    videoMaxBytes: env.VIDEO_MAX_BYTES,
    videoMaxSeconds: env.VIDEO_MAX_SECONDS,
  }));
