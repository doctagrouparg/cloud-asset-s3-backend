import type { Example } from "./examples.schemas.js";

// The sample has no table, so this is what Prisma would write from its model. A real module uses
// Prisma.TransactionClient instead, from src/generated/prisma/client.ts. The whole client fits too.
export interface Db {
  example: {
    findUnique(query: {
      where: { projectId_id: { projectId: string; id: string } };
      select: { id: true; name: true };
    }): Promise<Example | null>;
  };
}

// The only file that talks to the database. There is no query without the project.
export const createExamplesRepository = (db: Db) => ({
  find: (projectId: string, id: string): Promise<Example | null> =>
    db.example.findUnique({
      // With { projectId, id }, Prisma would ignore a project that is undefined, and find the ones
      // of all of them. This key fails.
      where: { projectId_id: { projectId, id } },
      // Only what the module needs, so that nothing else can get out.
      select: { id: true, name: true },
    }),
});

export type ExamplesRepository = ReturnType<typeof createExamplesRepository>;
