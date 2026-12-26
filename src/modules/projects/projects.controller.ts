import type { Request, Response } from "express";
import { sendData } from "../../shared/responses.js";
import type { Actor } from "../audit/index.js";
import {
  newProjectSchema,
  projectChangeSchema,
  projectParamsSchema,
  projectsQuerySchema,
} from "./projects.schemas.js";
import type { ProjectsService } from "./projects.service.js";

// Who does it, as allow() leaves it.
type ActorResponse = Response<unknown, { actor: Actor }>;

export const createProjectsController = (service: ProjectsService) => ({
  list: async (request: Request, response: Response) => {
    const { projects, meta } = await service.list(projectsQuerySchema.parse(request.query));
    sendData(response, projects, meta);
  },

  get: async (request: Request, response: Response) => {
    const { id } = projectParamsSchema.parse(request.params);
    sendData(response, await service.get(id));
  },

  create: async (request: Request, response: ActorResponse) => {
    const project = newProjectSchema.parse(request.body);
    sendData(response.status(201), await service.create(project, response.locals.actor));
  },

  update: async (request: Request, response: ActorResponse) => {
    const { id } = projectParamsSchema.parse(request.params);
    const change = projectChangeSchema.parse(request.body);
    sendData(response, await service.update(id, change, response.locals.actor));
  },
});

export type ProjectsController = ReturnType<typeof createProjectsController>;
