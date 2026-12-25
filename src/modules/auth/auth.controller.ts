import type { Request, Response } from "express";
import { sendData } from "../../shared/responses.js";
import { credentialsSchema, type SessionData } from "./auth.schemas.js";
import { type AuthService, maxAge } from "./auth.service.js";
import type { SessionResponse } from "./require-session.js";
import { clearSessionCookie, readSessionCookie, setSessionCookie } from "./session-cookie.js";

export const createAuthController = (service: AuthService) => ({
  logIn: async (request: Request, response: Response) => {
    const { token, user } = await service.logIn(credentialsSchema.parse(request.body), {
      ip: request.ip,
      userAgent: request.get("User-Agent"),
      token: readSessionCookie(request),
    });
    // The token only goes in the cookie: the code of a page could read it in the answer.
    setSessionCookie(response, token, maxAge);
    sendData(response, { user } satisfies SessionData);
  },

  getSession: (_request: Request, response: SessionResponse) => {
    sendData(response, { user: response.locals.user } satisfies SessionData);
  },

  logOut: async (request: Request, response: Response) => {
    await service.logOut(readSessionCookie(request));
    clearSessionCookie(response);
    sendData(response, null);
  },
});

export type AuthController = ReturnType<typeof createAuthController>;
