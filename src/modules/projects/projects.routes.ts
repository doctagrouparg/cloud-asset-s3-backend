import { Router } from "express";
import type { Allow } from "../../shared/access.js";
import type { ProjectsController } from "./projects.controller.js";

export const createProjectsRouter = (allow: Allow, controller: ProjectsController) => {
  const router = Router();

  router.get("/", allow("projects:read"), controller.list);
  router.post("/", allow("projects:write"), controller.create);
  router.get("/:id", allow("projects:read"), controller.get);
  router.patch("/:id", allow("projects:write"), controller.update);

  return router;
};
