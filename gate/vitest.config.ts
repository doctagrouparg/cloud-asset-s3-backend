import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The local engine asks Cloudflare for the data of a sample request, and nothing here uses it.
    env: { CLOUDFLARE_CF_FETCH_ENABLED: "false" },
  },
});
