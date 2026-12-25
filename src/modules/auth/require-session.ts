import type { NextFunction, Request, Response } from "express";
import type { User } from "../users/index.js";
import type { AuthService } from "./auth.service.js";
import { readSessionCookie } from "./session-cookie.js";

export type SessionResponse = Response<unknown, { user: User }>;

// For the routes that need somebody signed in. It leaves who it is in response.locals.
export const createRequireSession =
  (service: AuthService) =>
  async (request: Request, response: SessionResponse, next: NextFunction) => {
    response.locals.user = await service.findUser(readSessionCookie(request));
    next();
  };

export type RequireSession = ReturnType<typeof createRequireSession>;
