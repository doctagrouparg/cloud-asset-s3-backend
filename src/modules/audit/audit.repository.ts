import type { Db } from "../../lib/create-client.js";

type AuditLog = Db["orm"]["public"]["AuditLog"];
export type NewRecord = Parameters<AuditLog["create"]>[0];

// It only adds. The database does not let the programs change a record or delete it either.
export const createAuditRepository = (db: Db) => ({
  create: (data: NewRecord) => db.orm.public.AuditLog.create(data),
});

export type AuditRepository = ReturnType<typeof createAuditRepository>;
