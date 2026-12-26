import { expect, test } from "vitest";
import { platformLimitsSchema } from "./platform-limits.js";

const defaults = {
  imageMaxBytes: 26_214_400,
  videoMaxBytes: 209_715_200,
  videoMaxSeconds: 300,
};

test("without the variables, 25 MB for an image, and 200 MB and 5 minutes for a video", () => {
  expect(platformLimitsSchema.parse({})).toEqual(defaults);
});

test("each environment can have its own", () => {
  const env = { IMAGE_MAX_BYTES: "1", VIDEO_MAX_BYTES: "2", VIDEO_MAX_SECONDS: "3" };

  expect(platformLimitsSchema.parse(env)).toEqual({
    imageMaxBytes: 1,
    videoMaxBytes: 2,
    videoMaxSeconds: 3,
  });
});
