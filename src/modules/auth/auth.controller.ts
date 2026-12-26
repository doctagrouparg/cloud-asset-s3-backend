import type { Request, Response } from "express";
import { sendData } from "../../shared/responses.js";
import { permissionsOf, type User } from "../users/index.js";
import type { SessionResponse } from "./allow.js";
import { credentialsSchema, passwordChangeSchema, type SessionData } from "./auth.schemas.js";
import { type AuthService, maxAge } from "./auth.service.js";
import type { Csrf } from "./csrf.js";
import { clearSessionCookie, readSessionCookie, setSessionCookie } from "./session-cookie.js";

export const createAuthController = (service: AuthService, csrf: Csrf) => {
  const describe = (user: User, token: string | undefined): SessionData => ({
    user,
    permissions: [...permissionsOf[user.role]],
    csrfToken: csrf.tokenOf(token),
  });

  return {
    logIn: async (request: Request, response: Response) => {
      const { token, user } = await service.logIn(credentialsSchema.parse(request.body), {
        ip: request.ip,
        userAgent: request.get("User-Agent"),
        token: readSessionCookie(request),
      });
      // This one only goes in the cookie: the code of a page could read it in the answer.
      setSessionCookie(response, token, maxAge);
      sendData(response, describe(user, token));
    },

    getSession: (request: Request, response: SessionResponse) => {
      sendData(response, describe(response.locals.user, readSessionCookie(request)));
    },

    logOut: async (request: Request, response: SessionResponse) => {
      await service.logOut(readSessionCookie(request), response.locals.actor);
      clearSessionCookie(response);
      sendData(response, null);
    },

    changePassword: async (request: Request, response: SessionResponse) => {
      await service.changePassword(passwordChangeSchema.parse(request.body), response.locals);
      clearSessionCookie(response);
      sendData(response, null);
    },
  };
};

export type AuthController = ReturnType<typeof createAuthController>;
