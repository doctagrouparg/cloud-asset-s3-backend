import type { Request, Response } from "express";
import { sendData } from "../../shared/responses.js";
import { exampleParamsSchema } from "./examples.schemas.js";
import type { ExamplesService } from "./examples.service.js";

// The project comes from the credential, already checked. It is never the one that the client says.
type ProjectResponse = Response<unknown, { projectId: string }>;

// Checks what the client sent, and answers. The service decides.
export const createExamplesController = (service: ExamplesService) => ({
  get: async (request: Request, response: ProjectResponse) => {
    const { id } = exampleParamsSchema.parse(request.params);
    sendData(response, await service.get(response.locals.projectId, id));
  },
});

export type ExamplesController = ReturnType<typeof createExamplesController>;
