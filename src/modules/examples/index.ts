import type { Allow } from "../../shared/access.js";
import { createExamplesController } from "./examples.controller.js";
import { createExamplesRepository, type Db } from "./examples.repository.js";
import { createExamplesRouter } from "./examples.routes.js";
import { createExamplesService } from "./examples.service.js";

// This module is a sample, to copy when creating a real one.
//
// Puts the module together. It is the only file that the rest of the code can import. To change
// several modules at once, or none, each one is built with the same transaction as its "db".
export const createExamplesModule = ({ db }: { db: Db }) => {
  const service = createExamplesService({ repository: createExamplesRepository(db) });

  return {
    service,
    // Only src/app.ts creates it, with the allow() of the module auth.
    createRouter: (allow: Allow) => createExamplesRouter(allow, createExamplesController(service)),
  };
};

// For the contract.
export { examplesPaths } from "./examples.schemas.js";
// What another module receives when it needs this one.
export type { ExamplesService } from "./examples.service.js";
