import type { Request, Response } from "express";
import { sendData } from "../../shared/responses.js";
import { needsMfa, permissionsOf, type User } from "../users/index.js";
import type { SessionResponse } from "./allow.js";
import {
  credentialsSchema,
  idParamsSchema,
  mfaConfirmationSchema,
  mfaDisablingSchema,
  mfaVerificationSchema,
  ownPasswordSchema,
  passwordChangeSchema,
  type SessionData,
  sessionsQuerySchema,
} from "./auth.schemas.js";
import { type AuthService, maxAge } from "./auth.service.js";
import { mfaStepCookie, sessionCookie } from "./cookies.js";
import type { Csrf } from "./csrf.js";
import type { MfaService } from "./mfa.service.js";
import { mfaStepAge } from "./mfa-step.js";

interface Needs {
  service: AuthService;
  mfa: MfaService;
  csrf: Csrf;
}

const browserOf = (request: Request) => ({
  ip: request.ip,
  userAgent: request.get("User-Agent"),
  token: sessionCookie.read(request),
});

export const createAuthController = ({ service, mfa, csrf }: Needs) => {
  const describe = (user: User, hasMfa: boolean, token: string | undefined): SessionData => ({
    user,
    permissions: [...permissionsOf[user.role]],
    mfa: { enabled: hasMfa, required: needsMfa[user.role] },
    csrfToken: csrf.tokenOf(token),
  });

  const sendSession = (
    response: Response,
    { token, user }: { token: string; user: User },
    hasMfa: boolean,
  ) => {
    // This one only goes in the cookie: the code of a page could read it in the answer.
    sessionCookie.set(response, token, maxAge);
    sendData(response, describe(user, hasMfa, token));
  };

  const listSessions = async (userId: string, request: Request, response: Response) => {
    const query = sessionsQuerySchema.parse(request.query);
    const token = sessionCookie.read(request);
    const { sessions, meta } = await service.listSessions(userId, token, query);
    sendData(response, sessions, meta);
  };

  return {
    logIn: async (request: Request, response: Response) => {
      const credentials = credentialsSchema.parse(request.body);
      const result = await service.logIn(credentials, browserOf(request));
      if ("token" in result) return sendSession(response, result, false);
      mfaStepCookie.set(response, result.mfaStep, mfaStepAge);
      sendData(response, { mfaRequired: true });
    },

    verifyMfa: async (request: Request, response: Response) => {
      const { code } = mfaVerificationSchema.parse(request.body);
      const step = mfaStepCookie.read(request);
      const session = await service.verifyMfa(code, step, browserOf(request));
      mfaStepCookie.clear(response);
      sendSession(response, session, true);
    },

    getSession: (request: Request, response: SessionResponse) => {
      const { user, hasMfa } = response.locals;
      sendData(response, describe(user, hasMfa, sessionCookie.read(request)));
    },

    logOut: async (request: Request, response: SessionResponse) => {
      await service.logOut(sessionCookie.read(request), response.locals.actor);
      sessionCookie.clear(response);
      sendData(response, null);
    },

    changePassword: async (request: Request, response: SessionResponse) => {
      await service.changePassword(passwordChangeSchema.parse(request.body), response.locals);
      sessionCookie.clear(response);
      sendData(response, null);
    },

    listOwnSessions: (request: Request, response: SessionResponse) =>
      listSessions(response.locals.user.id, request, response),

    closeOwnSession: async (request: Request, response: SessionResponse) => {
      const { id } = idParamsSchema.parse(request.params);
      const token = sessionCookie.read(request);
      const wasCurrent = await service.closeSession(id, token, response.locals);
      if (wasCurrent) sessionCookie.clear(response);
      sendData(response, null);
    },

    listSessionsOf: (request: Request, response: Response) =>
      listSessions(idParamsSchema.parse(request.params).id, request, response),

    closeSessionsOf: async (request: Request, response: SessionResponse) => {
      const { id } = idParamsSchema.parse(request.params);
      await service.closeSessions(id, response.locals.actor);
      sendData(response, null);
    },

    setUpMfa: async (request: Request, response: SessionResponse) => {
      const { currentPassword } = ownPasswordSchema.parse(request.body);
      sendData(response, await mfa.setUp(currentPassword, response.locals));
    },

    confirmMfa: async (request: Request, response: SessionResponse) => {
      const { code } = mfaConfirmationSchema.parse(request.body);
      sendData(response, await mfa.confirm(code, response.locals));
    },

    disableMfa: async (request: Request, response: SessionResponse) => {
      await mfa.disable(mfaDisablingSchema.parse(request.body), response.locals);
      sendData(response, null);
    },

    resetMfaOf: async (request: Request, response: SessionResponse) => {
      await mfa.reset(idParamsSchema.parse(request.params).id, response.locals);
      sendData(response, null);
    },
  };
};

export type AuthController = ReturnType<typeof createAuthController>;
