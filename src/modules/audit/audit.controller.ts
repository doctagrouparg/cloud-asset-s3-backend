import type { Request, Response } from "express";
import { sendData } from "../../shared/responses.js";
import { recordsQuerySchema } from "./audit.schemas.js";
import type { AuditService } from "./audit.service.js";

export const createAuditController = (service: AuditService) => ({
  list: async (request: Request, response: Response) => {
    const { records, nextCursor } = await service.list(recordsQuerySchema.parse(request.query));
    sendData(response, records, { nextCursor });
  },
});

export type AuditController = ReturnType<typeof createAuditController>;
