import type { ErrorRequestHandler } from "express";
import { z } from "zod";
import { logger } from "../logger.js";
import { AppError, RateLimitedError, ValidationError } from "./app-error.js";

const toAppError = (error: unknown) => {
  if (error instanceof AppError) return error;

  // The routes check what they receive with schema.parse().
  if (error instanceof z.ZodError) {
    return new ValidationError(
      error.issues.map(({ path, message }) => ({ field: path.join(".") || "body", message })),
    );
  }

  // Express adds the status when a parameter of the URL cannot be decoded, like "/assets/%E0".
  if (error instanceof URIError && "status" in error) {
    return new ValidationError([{ field: "url", message: "Está mal codificada" }]);
  }
};

// Every error ends here, also the ones of the async routes.
export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  const requestId = response.get("X-Request-Id");
  const known = toAppError(error);

  // The client only gets the ID. With it, the reason can be found here.
  if (!known || response.headersSent) logger.error({ requestId, err: error }, "Request failed");

  // Part of the answer was already sent. Cutting it is how the client finds out that it is not whole.
  if (response.headersSent) {
    response.destroy();
    return;
  }

  const { statusCode, code, message, details } =
    known ?? new AppError("Error interno del servidor", "INTERNAL_ERROR");
  if (known instanceof RateLimitedError) response.set("Retry-After", `${known.retryAfter}`);
  // The route could have set another type before it failed.
  response.status(statusCode).type("json");
  response.json({ error: { code, message, requestId, details } });
};
