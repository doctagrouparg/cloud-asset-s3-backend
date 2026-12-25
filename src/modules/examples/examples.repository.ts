import type { Example } from "./examples.schemas.js";

// The sample has no table, so this is the part of Prisma that it uses. A real module takes "Db" from
// src/lib/create-client.ts instead.
export interface Db {
  orm: {
    public: {
      Example: {
        where(filter: { projectId: string; id: string }): {
          select(...fields: (keyof Example)[]): { first(): Promise<Example | null> };
        };
      };
    };
  };
}

// The only file that talks to the database. There is no query without the project.
export const createExamplesRepository = (db: Db) => ({
  find: (projectId: string, id: string): Promise<Example | null> =>
    // In "where", Prisma fails if the project is undefined. In "with" it would leave it out, and find
    // the ones of all of them.
    db.orm.public.Example.where({ projectId, id })
      // Only what the module needs, so that nothing else can get out.
      .select("id", "name")
      .first(),
});

export type ExamplesRepository = ReturnType<typeof createExamplesRepository>;
