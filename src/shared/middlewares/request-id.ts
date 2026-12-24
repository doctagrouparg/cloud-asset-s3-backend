import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

// It is always a new one. If the client could choose it, two requests could have the same.
export const requestId: RequestHandler = (_request, response, next) => {
  response.set("X-Request-Id", randomUUID());
  next();
};
