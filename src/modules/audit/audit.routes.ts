import { Router } from "express";
import type { Allow } from "../../shared/access.js";
import type { AuditController } from "./audit.controller.js";

export const createAuditRouter = (allow: Allow, controller: AuditController) => {
  const router = Router();

  router.get("/", allow("audit:read"), controller.list);

  return router;
};
