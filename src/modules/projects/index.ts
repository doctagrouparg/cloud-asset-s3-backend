import type { Db } from "../../lib/create-client.js";
import type { Allow } from "../../shared/access.js";
import { createAuditModule } from "../audit/index.js";
import { createProjectsController } from "./projects.controller.js";
import { createProjectsRepository } from "./projects.repository.js";
import { createProjectsRouter } from "./projects.routes.js";
import type { Limits } from "./projects.schemas.js";
import { createProjectsService } from "./projects.service.js";

export interface ProjectsNeeds {
  db: Db;
  platformLimits: Limits;
}

export const createProjectsModule = ({ db, platformLimits }: ProjectsNeeds) => {
  const service = createProjectsService({
    repository: createProjectsRepository(db),
    platformLimits,
    inTransaction: (run) =>
      db.transaction((tx) =>
        run({
          repository: createProjectsRepository(tx),
          audit: createAuditModule({ db: tx }).service,
        }),
      ),
  });

  return {
    service,
    createRouter: (allow: Allow) => createProjectsRouter(allow, createProjectsController(service)),
  };
};

// For the contract.
export { projectsPaths } from "./projects.schemas.js";
export type { ProjectsService } from "./projects.service.js";
