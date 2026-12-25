import { defineConfig } from "vitest/config";

const docker = ["tests/image.test.ts", "tests/environment.test.ts"];
const globalSetup = "tests/services.ts";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["src/**/*.test.ts"] } },
      {
        test: {
          name: "integration",
          include: ["tests/*.test.ts"],
          exclude: docker,
          globalSetup,
        },
      },
      // These two build the image, so "pnpm test" does not run them.
      { test: { name: "image", include: ["tests/image.test.ts"], globalSetup } },
      { test: { name: "environment", include: ["tests/environment.test.ts"] } },
    ],
  },
});
