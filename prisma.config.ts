import { defineConfig } from "prisma/config";

// Only the commands of Prisma use it: src/lib/prisma.ts connects the programs, with another user.
export default defineConfig({
  // The checks run "prisma generate" and "prisma validate" without it, and env() would reject that.
  datasource: { url: process.env.DATABASE_OWNER_URL },
});
