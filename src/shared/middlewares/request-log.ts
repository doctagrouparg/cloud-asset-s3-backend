import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestHandler } from "express";
import { logger } from "../logger.js";

// One line for each request, when it ends. It leaves out the headers, the body and what goes after
// the "?" of the address: there can be keys, cookies and names of files in them.
export const requestLog: RequestHandler = ({ method, path }, response, next) => {
  const start = performance.now();

  const log = () => {
    const status = response.headersSent ? response.statusCode : undefined;
    const ms = Math.round(performance.now() - start);
    const message = response.writableFinished ? "Request answered" : "Request cut";
    logger.info({ method, path, status, ms }, message);
  };
  // The event comes from the connection. Without bind(), the line would not know its request.
  response.on("close", AsyncLocalStorage.bind(log));
  next();
};
