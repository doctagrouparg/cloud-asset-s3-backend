import { Router } from "express";
import type { Allow } from "../../shared/access.js";
import type { ExamplesController } from "./examples.controller.js";

// The address of each route, and the permission that it asks for.
export const createExamplesRouter = (allow: Allow, controller: ExamplesController) => {
  const router = Router();

  router.get("/:id", allow("projects:read"), controller.get);

  return router;
};
