import type { Request, Response } from "express";
import { type Allow, allowAnybody, declareAccess } from "../../shared/access.js";
import { ForbiddenError } from "../../shared/errors/app-error.js";
import type { Actor } from "../audit/index.js";
import { permissionsOf, type User } from "../users/index.js";
import { type AuthService, actorOf } from "./auth.service.js";
import type { Csrf } from "./csrf.js";
import { readSessionCookie } from "./session-cookie.js";

// The actor is who the audit log says that it was.
export type SessionResponse = Response<unknown, { user: User; actor: Actor }>;

const readOnly = ["GET", "HEAD"];

// Unless the route is for anybody, it leaves who is using it in response.locals.
export const createAllow =
  (service: AuthService, csrf: Csrf): Allow =>
  (access) => {
    if (access === "public") return allowAnybody;

    return declareAccess(access, async (request: Request, response: Response, next) => {
      const token = readSessionCookie(request);
      // Before looking for the session, which writes when it was used.
      if (token && !readOnly.includes(request.method)) csrf.check(request, token);
      // Its role is read each time too, so changing it counts from the next request.
      const user = await service.findUser(token);
      if (access !== "session" && !permissionsOf[user.role].includes(access)) {
        throw new ForbiddenError(`Falta el permiso ${access}`);
      }
      const who: SessionResponse["locals"] = { user, actor: actorOf(user, request.ip) };
      Object.assign(response.locals, who);
      next();
    });
  };
