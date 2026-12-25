import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { withIds } from "../logger.js";

// It is always a new one. If the client could choose it, two requests could have the same.
export const requestId: RequestHandler = (_request, response, next) => {
  const id = randomUUID();
  response.set("X-Request-Id", id);
  withIds({ requestId: id }, next);
};
