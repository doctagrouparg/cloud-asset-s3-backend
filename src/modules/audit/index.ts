import type { Db } from "../../lib/create-client.js";
import type { Allow } from "../../shared/access.js";
import { createAuditController } from "./audit.controller.js";
import { createAuditRepository } from "./audit.repository.js";
import { createAuditRouter } from "./audit.routes.js";
import { createAuditService } from "./audit.service.js";

// To record something, with the same "db" as the change, which has to be a transaction: both are
// saved, or none.
export const createAuditModule = ({ db }: { db: Db }) => {
  const service = createAuditService(createAuditRepository(db));

  return {
    service,
    createRouter: (allow: Allow) => createAuditRouter(allow, createAuditController(service)),
  };
};

// For the contract.
export { auditPaths } from "./audit.schemas.js";
export { type Action, type Actor, type AuditService, system } from "./audit.service.js";
