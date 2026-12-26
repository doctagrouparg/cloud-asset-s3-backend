import type { Request, Response } from "express";
import { sendData } from "../../shared/responses.js";
import { permissionsOf, type User } from "../users/index.js";
import type { SessionResponse } from "./allow.js";
import {
  credentialsSchema,
  idParamsSchema,
  mfaConfirmationSchema,
  passwordChangeSchema,
  type SessionData,
  sessionsQuerySchema,
} from "./auth.schemas.js";
import { type AuthService, maxAge } from "./auth.service.js";
import type { Csrf } from "./csrf.js";
import type { MfaService } from "./mfa.service.js";
import { clearSessionCookie, readSessionCookie, setSessionCookie } from "./session-cookie.js";

interface Needs {
  service: AuthService;
  mfa: MfaService;
  csrf: Csrf;
}

export const createAuthController = ({ service, mfa, csrf }: Needs) => {
  const describe = (user: User, token: string | undefined): SessionData => ({
    user,
    permissions: [...permissionsOf[user.role]],
    csrfToken: csrf.tokenOf(token),
  });

  const listSessions = async (userId: string, request: Request, response: Response) => {
    const query = sessionsQuerySchema.parse(request.query);
    const token = readSessionCookie(request);
    const { sessions, meta } = await service.listSessions(userId, token, query);
    sendData(response, sessions, meta);
  };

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

    listOwnSessions: (request: Request, response: SessionResponse) =>
      listSessions(response.locals.user.id, request, response),

    closeOwnSession: async (request: Request, response: SessionResponse) => {
      const { id } = idParamsSchema.parse(request.params);
      const token = readSessionCookie(request);
      const wasCurrent = await service.closeSession(id, token, response.locals);
      if (wasCurrent) clearSessionCookie(response);
      sendData(response, null);
    },

    listSessionsOf: (request: Request, response: Response) =>
      listSessions(idParamsSchema.parse(request.params).id, request, response),

    closeSessionsOf: async (request: Request, response: SessionResponse) => {
      const { id } = idParamsSchema.parse(request.params);
      await service.closeSessions(id, response.locals.actor);
      sendData(response, null);
    },

    setUpMfa: async (_request: Request, response: SessionResponse) => {
      sendData(response, await mfa.setUp(response.locals.user));
    },

    confirmMfa: async (request: Request, response: SessionResponse) => {
      const { code } = mfaConfirmationSchema.parse(request.body);
      sendData(response, await mfa.confirm(code, response.locals));
    },
  };
};

export type AuthController = ReturnType<typeof createAuthController>;
