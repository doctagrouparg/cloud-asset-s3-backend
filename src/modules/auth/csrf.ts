import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { ForbiddenError } from "../../shared/errors/app-error.js";

export const csrfHeader = "X-CSRF-Token";

const isSame = (one: string, other: string) => {
  const [first, second] = [Buffer.from(one), Buffer.from(other)];
  return first.length === second.length && timingSafeEqual(first, second);
};

export interface CsrfNeeds {
  // The address of the dashboard: the only one that can change something with the cookie.
  adminUrl: string;
  sessionSecret: string;
}

// The browser sends the cookie by itself, even if another site makes the request. These two are what
// the other site cannot do: say that it is the dashboard, and read an answer of the API.
export const createCsrf = ({ adminUrl, sessionSecret }: CsrfNeeds) => {
  const { origin } = new URL(adminUrl);

  // It comes from the token of the session, so it is not kept anywhere and it ends with it.
  const tokenOf = (sessionToken = "") =>
    createHmac("sha256", sessionSecret).update(sessionToken).digest("base64url");

  const checkOrigin = (request: Request) => {
    // The address is the one of the configuration: the one of the request can be invented. Every
    // browser sends this header with a change.
    if (request.get("Origin") !== origin) throw new ForbiddenError("El pedido no es del dashboard");
  };

  return {
    tokenOf,

    check(request: Request, sessionToken: string) {
      checkOrigin(request);
      if (!isSame(request.get(csrfHeader) ?? "", tokenOf(sessionToken))) {
        throw new ForbiddenError("Hay que cargar la página de nuevo");
      }
    },

    // To sign in there is still no session, and no token. Without this, another site could sign a
    // person in with the account of somebody else.
    requireOrigin(request: Request, _response: Response, next: NextFunction) {
      checkOrigin(request);
      next();
    },
  };
};

export type Csrf = ReturnType<typeof createCsrf>;
