import express, { Router } from "express";
import helmet from "helmet";
import { z } from "zod";
import { isReady } from "./lib/ready.js";
import { createAuditModule } from "./modules/audit/index.js";
import { type AuthNeeds, createAuthModule } from "./modules/auth/index.js";
import { createProjectsModule, type ProjectsNeeds } from "./modules/projects/index.js";
import { allowAnybody, checkAccess } from "./shared/access.js";
import { NotFoundError } from "./shared/errors/app-error.js";
import { errorHandler } from "./shared/errors/error-handler.js";
import { jsonBody } from "./shared/middlewares/json-body.js";
import { requestId } from "./shared/middlewares/request-id.js";
import { requestLog } from "./shared/middlewares/request-log.js";

// The routes of all the modules.
export const createRoutes = (needs: AuthNeeds & ProjectsNeeds) => {
  const routes = Router();
  const auth = createAuthModule(needs);

  routes.use("/auth", auth.router);
  routes.use("/users", auth.userAuthRouter);
  routes.use("/projects", createProjectsModule(needs).createRouter(auth.allow));
  routes.use("/audit-logs", createAuditModule(needs).createRouter(auth.allow));

  return routes;
};

// Builds the API without opening a port, so that the tests can use it too, with their own routes.
export const createApp = (routes: Router) => {
  // The client reads why a value was rejected, so Zod says it in Spanish. By now it has already
  // checked the environment variables, and what it says about them stays in English.
  z.config(z.locales.es());

  const app = express();
  // Nginx is in front. Without this, everybody would have its IP address. With 1, only what Nginx
  // says counts, and not what the client could have written in that header.
  app.set("trust proxy", 1);
  // helmet() also does it, but Express answers by itself when it cannot read the address.
  app.disable("x-powered-by");

  // These go first, so that the errors have their headers too.
  app.use(helmet());
  app.use(requestId);
  // Without it, the browser keeps a copy of the answers, which is still there after signing out.
  app.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  // Docker asks every few seconds, so these two go before the log.
  app.get("/health", allowAnybody, (_request, response) => {
    response.sendStatus(200);
  });
  app.get("/ready", allowAnybody, async (_request, response) => {
    response.sendStatus((await isReady()) ? 200 : 503);
  });
  app.use(requestLog);
  app.use(jsonBody);
  app.use("/api/v1", routes);
  app.use(() => {
    throw new NotFoundError("Ruta no encontrada");
  });
  app.use(errorHandler);
  checkAccess(app.router);

  return app;
};
