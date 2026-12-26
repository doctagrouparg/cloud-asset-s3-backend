import type { NextFunction, Request, Response } from "express";
import type { Actor } from "../audit/index.js";
import type { User } from "../users/index.js";
import { type AuthService, actorOf } from "./auth.service.js";
import type { Csrf } from "./csrf.js";
import { readSessionCookie } from "./session-cookie.js";

// The actor is who the audit log says that it was.
export type SessionResponse = Response<unknown, { user: User; actor: Actor }>;

const readOnly = ["GET", "HEAD"];

// For the routes that need somebody signed in. It leaves who it is in response.locals.
export const createRequireSession =
  (service: AuthService, csrf: Csrf) =>
  async (request: Request, response: SessionResponse, next: NextFunction) => {
    const token = readSessionCookie(request);
    // Before looking for the session, which writes when it was used.
    if (token && !readOnly.includes(request.method)) csrf.check(request, token);
    const user = await service.findUser(token);
    response.locals.user = user;
    response.locals.actor = actorOf(user, request.ip);
    next();
  };

export type RequireSession = ReturnType<typeof createRequireSession>;
