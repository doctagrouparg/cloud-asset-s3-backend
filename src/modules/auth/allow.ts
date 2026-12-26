import type { Request, Response } from "express";
import { type Allow, allowAnybody, declareAccess, isPermission } from "../../shared/access.js";
import { ForbiddenError, MfaSetupRequiredError } from "../../shared/errors/app-error.js";
import { needsMfa, permissionsOf } from "../users/index.js";
import type { AuthService } from "./auth.service.js";
import { sessionCookie } from "./cookies.js";
import type { Csrf } from "./csrf.js";
import { actorOf, type Who } from "./who.js";

export type SessionResponse = Response<unknown, Who>;

const readOnly = ["GET", "HEAD"];

// Unless the route is for anybody, it leaves who is using it in response.locals.
export const createAllow =
  (service: AuthService, csrf: Csrf): Allow =>
  (access) => {
    if (access === "public") return allowAnybody;

    return declareAccess(access, async (request: Request, response: Response, next) => {
      const token = sessionCookie.read(request);
      // Before looking for the session, which writes when it was used.
      if (token && !readOnly.includes(request.method)) csrf.check(request, token);
      // Its role is read each time too, so changing it counts from the next request.
      const { user, hasMfa } = await service.findUser(token);
      if (access !== "mfa-pending" && needsMfa[user.role] && !hasMfa) {
        throw new MfaSetupRequiredError();
      }
      if (isPermission(access) && !permissionsOf[user.role].includes(access)) {
        throw new ForbiddenError(`Falta el permiso ${access}`);
      }
      const who: Who = { user, actor: actorOf(user, request.ip), hasMfa };
      Object.assign(response.locals, who);
      next();
    });
  };
