import express, { Router } from "express";
import helmet from "helmet";
import { z } from "zod";
import { isReady } from "./lib/ready.js";
import { NotFoundError } from "./shared/errors/app-error.js";
import { errorHandler } from "./shared/errors/error-handler.js";
import { jsonBody } from "./shared/middlewares/json-body.js";
import { requestId } from "./shared/middlewares/request-id.js";
import { requestLog } from "./shared/middlewares/request-log.js";

// Builds the API without opening a port, so that the tests can use it too, with their own routes.
export const createApp = (routes = Router()) => {
  // The client reads why a value was rejected, so Zod says it in Spanish. By now it has already
  // checked the environment variables, and what it says about them stays in English.
  z.config(z.locales.es());

  const app = express();
  // helmet() also does it, but Express answers by itself when it cannot read the address.
  app.disable("x-powered-by");

  // It goes first, so that the errors have its headers too.
  app.use(helmet());
  app.use(requestId);
  // Docker asks every few seconds, so these two go before the log.
  app.get("/health", (_request, response) => {
    response.sendStatus(200);
  });
  app.get("/ready", async (_request, response) => {
    response.sendStatus((await isReady()) ? 200 : 503);
  });
  app.use(requestLog);
  app.use(jsonBody);
  app.use("/api/v1", routes);
  app.use(() => {
    throw new NotFoundError("Ruta no encontrada");
  });
  app.use(errorHandler);

  return app;
};
