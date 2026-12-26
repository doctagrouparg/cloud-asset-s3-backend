import type { Redis } from "ioredis";
import type { Db } from "../../lib/create-client.js";
import { createEncryption } from "../../shared/encryption.js";
import { createAuditModule } from "../audit/index.js";
import { createUsersModule } from "../users/index.js";
import { createAllow } from "./allow.js";
import { createAuthController } from "./auth.controller.js";
import { createAuthRepository } from "./auth.repository.js";
import { createAuthRouter, createUserAuthRouter } from "./auth.routes.js";
import { createAuthService } from "./auth.service.js";
import { type CsrfNeeds, createCsrf } from "./csrf.js";
import { createLoginAttempts } from "./login-attempts.js";
import { createMfaRepository } from "./mfa.repository.js";
import { createMfaService } from "./mfa.service.js";
import { createMfaCodes } from "./mfa-codes.js";
import { createMfaStep } from "./mfa-step.js";
import { createOwnPassword } from "./own-password.js";

const createModules = (db: Db) => ({
  sessions: createAuthRepository(db),
  mfa: createMfaRepository(db),
  users: createUsersModule({ db }).service,
  audit: createAuditModule({ db }).service,
});

type Modules = ReturnType<typeof createModules>;

export interface AuthNeeds extends CsrfNeeds {
  db: Db;
  redis: Redis;
  appEnv: string;
  // 32 bytes.
  encryptionKey: Buffer;
  // The tests move it, so that they do not have to wait for a session to end.
  now?: () => Date;
}

export const createAuthModule = ({
  db,
  redis,
  appEnv,
  encryptionKey,
  now = () => new Date(),
  ...rest
}: AuthNeeds) => {
  const csrf = createCsrf(rest);
  const inTransaction = <Result>(run: (modules: Modules) => Promise<Result>) =>
    db.transaction((tx) => run(createModules(tx)));
  const modules = createModules(db);
  const attempts = createLoginAttempts(redis, now);
  const checkOwnPassword = createOwnPassword({ ...modules, attempts });
  const encryption = createEncryption(encryptionKey);
  const codes = createMfaCodes({ encryption, now });
  const service = createAuthService({
    ...modules,
    attempts,
    checkOwnPassword,
    codes,
    mfaStep: createMfaStep({ ...rest, now }),
    now,
    inTransaction,
  });
  const mfa = createMfaService({
    ...modules,
    attempts,
    encryption,
    codes,
    checkOwnPassword,
    // Somebody can have an account with the same email in each environment. With the same name too, some
    // applications keep only the last one.
    issuer: appEnv === "production" ? "cloud-asset-s3" : `cloud-asset-s3 (${appEnv})`,
    now,
    inTransaction,
  });

  const allow = createAllow(service, csrf);
  const controller = createAuthController({ service, mfa, csrf });

  return {
    // What the routes of every module say who can use them with.
    allow,
    router: createAuthRouter({ allow, controller, requireOrigin: csrf.requireOrigin }),
    userAuthRouter: createUserAuthRouter({ allow, controller }),
  };
};

// For the contract.
export { authPaths } from "./auth.schemas.js";
export { sessionCookie } from "./cookies.js";
export { csrfHeader } from "./csrf.js";
