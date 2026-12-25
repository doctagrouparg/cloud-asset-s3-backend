import type { Db } from "../../lib/create-client.js";
import { createAuditRepository } from "./audit.repository.js";
import { createAuditService } from "./audit.service.js";

// With the same "db" as the change that it records, which has to be a transaction: both are saved, or
// none.
export const createAuditModule = ({ db }: { db: Db }) => ({
  service: createAuditService(createAuditRepository(db)),
});

export { type Actor, type AuditService, system } from "./audit.service.js";
