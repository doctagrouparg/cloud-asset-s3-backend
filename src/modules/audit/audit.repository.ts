import { optionalFilters } from "@prisma/orm-postgres/orm-client";
import type { Db } from "../../lib/create-client.js";
import type { Position } from "../../shared/cursor.js";

type AuditLog = Db["orm"]["public"]["AuditLog"];
export type NewRecord = Parameters<AuditLog["create"]>[0];

interface Search {
  // Without it, the records of every project. All of these have to be here, even if they are
  // undefined, so that nobody forgets this one.
  projectId: string | undefined;
  actorId: string | undefined;
  action: string | undefined;
  from: Date | undefined;
  to: Date | undefined;
  cursor: Position | undefined;
  limit: number;
}

// It only adds and reads. The database does not let the programs change a record or delete it either.
export const createAuditRepository = (db: Db) => ({
  create: (data: NewRecord) => db.orm.public.AuditLog.create(data),

  list: ({ from, to, cursor, limit, ...filters }: Search) =>
    db.orm.public.AuditLog.with(optionalFilters(filters))
      .with((logs) => from !== undefined && logs.where((log) => log.createdAt.gte(from)))
      .with((logs) => to !== undefined && logs.where((log) => log.createdAt.lt(to)))
      .orderBy([(log) => log.createdAt.desc(), (log) => log.id.desc()])
      .with(
        (logs) =>
          cursor !== undefined &&
          // cursor() alone reads every record that is newer: the condition that it writes cannot use
          // the index. With the first one, PostgreSQL starts where the last page ended.
          logs.where((log) => log.createdAt.lte(cursor.createdAt)).cursor(cursor),
      )
      .limit(limit)
      .all(),
});

export type AuditRepository = ReturnType<typeof createAuditRepository>;
