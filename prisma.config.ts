import { defineConfig } from "@prisma/orm-postgres/config";
import { definePrismaConfig } from "prisma/config";

// Only for the commands of Prisma. The image does not have them: there, src/entrypoints/migrate.ts
// applies the migrations.
export default definePrismaConfig({
  // Without this, Prisma also looks for a configuration in the folders above this one.
  parent: false,
  orm: defineConfig({
    contract: "prisma/contract.prisma",
    output: "src/generated/prisma",
    migrations: { dir: "prisma/migrations" },
    // "generate" and "db:plan" do not connect, so it can be missing.
    db: { connection: process.env.DATABASE_OWNER_URL },
  }),
  skills: { check: false },
});
