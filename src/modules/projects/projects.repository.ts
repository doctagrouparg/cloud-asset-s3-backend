import type { Db } from "../../lib/create-client.js";
import { ConflictError } from "../../shared/errors/app-error.js";
import type { Range } from "../../shared/pages.js";
import type { Limits } from "./projects.schemas.js";

// What the client can change.
export interface Editable extends Limits {
  name: string;
  slug: string;
}

interface NewRow extends Editable {
  quotaStorageBytes: number;
  quotaAssets: number;
  quotaVideoMinutes: number;
}

// PostgreSQL is who knows if a slug is taken. Looking for it before would not be enough: two requests
// at the same time would both find it free.
const checkSlug = async <Result>(write: Promise<Result>) => {
  try {
    return await write;
  } catch (error) {
    // The code of a value that is repeated. Nothing else in the table can be.
    if (error instanceof Error && "sqlState" in error && error.sqlState === "23505") {
      throw new ConflictError("Ya hay un proyecto con ese slug");
    }
    throw error;
  }
};

export const createProjectsRepository = (db: Db) => ({
  list: ({ offset, limit }: Range) =>
    db.orm.public.Project.orderBy((project) => project.slug.asc())
      .offset(offset)
      .limit(limit)
      .all(),

  count: async () =>
    (await db.orm.public.Project.aggregate((agg) => ({ total: agg.count() }))).total,

  find: (id: string) => db.orm.public.Project.where({ id }).first(),

  create: (data: NewRow) => checkSlug(db.orm.public.Project.create(data)),

  // Null if it is not as it was seen: another request could have just changed it.
  update: (seen: { id: string; updatedAt: Date }, data: Partial<Editable> & { updatedAt: Date }) =>
    checkSlug(
      db.orm.public.Project.where({ id: seen.id, updatedAt: seen.updatedAt }).updateFirst(data),
    ),
});

export type ProjectsRepository = ReturnType<typeof createProjectsRepository>;
export type ProjectRow = Awaited<ReturnType<ProjectsRepository["create"]>>;
