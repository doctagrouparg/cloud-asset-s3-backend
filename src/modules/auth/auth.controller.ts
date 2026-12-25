import type { Request, Response } from "express";
import { sendData } from "../../shared/responses.js";
import { credentialsSchema, type SessionData } from "./auth.schemas.js";
import { type AuthService, maxAge } from "./auth.service.js";
import type { Csrf } from "./csrf.js";
import type { SessionResponse } from "./require-session.js";
import { clearSessionCookie, readSessionCookie, setSessionCookie } from "./session-cookie.js";

export const createAuthController = (service: AuthService, csrf: Csrf) => ({
  logIn: async (request: Request, response: Response) => {
    const { token, user } = await service.logIn(credentialsSchema.parse(request.body), {
      ip: request.ip,
      userAgent: request.get("User-Agent"),
      token: readSessionCookie(request),
    });
    // This one only goes in the cookie: the code of a page could read it in the answer.
    setSessionCookie(response, token, maxAge);
    sendData(response, { user, csrfToken: csrf.tokenOf(token) } satisfies SessionData);
  },

  getSession: (request: Request, response: SessionResponse) => {
    const csrfToken = csrf.tokenOf(readSessionCookie(request));
    sendData(response, { user: response.locals.user, csrfToken } satisfies SessionData);
  },

  logOut: async (request: Request, response: SessionResponse) => {
    await service.logOut(readSessionCookie(request), response.locals.actor);
    clearSessionCookie(response);
    sendData(response, null);
  },
});

export type AuthController = ReturnType<typeof createAuthController>;
