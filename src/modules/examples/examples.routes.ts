import { Router } from "express";
import type { ExamplesController } from "./examples.controller.js";

// The address of each route and, once there are permissions, the one that it asks for.
export const createExamplesRouter = (controller: ExamplesController) => {
  const router = Router();

  router.get("/:id", controller.get);

  return router;
};
