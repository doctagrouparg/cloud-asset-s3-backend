import type { NextFunction, Request, Response } from "express";
import type { User } from "../users/index.js";
import type { AuthService } from "./auth.service.js";
import type { Csrf } from "./csrf.js";
import { readSessionCookie } from "./session-cookie.js";

export type SessionResponse = Response<unknown, { user: User }>;

const readOnly = ["GET", "HEAD"];

// For the routes that need somebody signed in. It leaves who it is in response.locals.
export const createRequireSession =
  (service: AuthService, csrf: Csrf) =>
  async (request: Request, response: SessionResponse, next: NextFunction) => {
    const token = readSessionCookie(request);
    // Before looking for the session, which writes when it was used.
    if (token && !readOnly.includes(request.method)) csrf.check(request, token);
    response.locals.user = await service.findUser(token);
    next();
  };

export type RequireSession = ReturnType<typeof createRequireSession>;
