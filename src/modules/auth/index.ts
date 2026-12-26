import type { Redis } from "ioredis";
import type { Db } from "../../lib/create-client.js";
import { createAuditModule } from "../audit/index.js";
import { createUsersModule } from "../users/index.js";
import { createAllow } from "./allow.js";
import { createAuthController } from "./auth.controller.js";
import { createAuthRepository } from "./auth.repository.js";
import { createAuthRouter, createUserSessionsRouter } from "./auth.routes.js";
import { createAuthService } from "./auth.service.js";
import { type CsrfNeeds, createCsrf } from "./csrf.js";
import { createLoginAttempts } from "./login-attempts.js";

const createModules = (db: Db) => ({
  sessions: createAuthRepository(db),
  users: createUsersModule({ db }).service,
  audit: createAuditModule({ db }).service,
});

export interface AuthNeeds extends CsrfNeeds {
  db: Db;
  redis: Redis;
  // The tests move it, so that they do not have to wait for a session to end.
  now?: () => Date;
}

export const createAuthModule = ({ db, redis, now = () => new Date(), ...rest }: AuthNeeds) => {
  const csrf = createCsrf(rest);
  const service = createAuthService({
    ...createModules(db),
    attempts: createLoginAttempts(redis, now),
    now,
    inTransaction: (run) => db.transaction((tx) => run(createModules(tx))),
  });

  const allow = createAllow(service, csrf);
  const controller = createAuthController(service, csrf);

  return {
    // What the routes of every module say who can use them with.
    allow,
    router: createAuthRouter({ allow, controller, requireOrigin: csrf.requireOrigin }),
    userSessionsRouter: createUserSessionsRouter({ allow, controller }),
  };
};

// For the contract.
export { authPaths } from "./auth.schemas.js";
export { csrfHeader } from "./csrf.js";
export { sessionCookieName } from "./session-cookie.js";
