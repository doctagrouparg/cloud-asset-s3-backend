import type { Redis } from "ioredis";
import type { Db } from "../../lib/create-client.js";
import { createAuditModule } from "../audit/index.js";
import { createUsersModule } from "../users/index.js";
import { createAuthController } from "./auth.controller.js";
import { createAuthRepository } from "./auth.repository.js";
import { createAuthRouter } from "./auth.routes.js";
import { createAuthService } from "./auth.service.js";
import { type CsrfNeeds, createCsrf } from "./csrf.js";
import { createLoginAttempts } from "./login-attempts.js";
import { createRequireSession } from "./require-session.js";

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

  return {
    router: createAuthRouter({
      controller: createAuthController(service, csrf),
      requireOrigin: csrf.requireOrigin,
      requireSession: createRequireSession(service, csrf),
    }),
  };
};

// For the contract.
export { authPaths } from "./auth.schemas.js";
export { csrfHeader } from "./csrf.js";
export { sessionCookieName } from "./session-cookie.js";
