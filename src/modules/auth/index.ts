import type { Prisma } from "../../generated/prisma/client.js";
import { createUsersModule } from "../users/index.js";
import { createAuthController } from "./auth.controller.js";
import { createAuthRepository } from "./auth.repository.js";
import { createAuthRouter } from "./auth.routes.js";
import { createAuthService } from "./auth.service.js";
import { createRequireSession } from "./require-session.js";

const createModules = (db: Prisma.TransactionClient) => ({
  sessions: createAuthRepository(db),
  users: createUsersModule({ db }).service,
});

interface Needs {
  db: Prisma.TransactionClient;
  // The tests move it, so that they do not have to wait for a session to end.
  now?: () => Date;
}

export const createAuthModule = ({ db, now = () => new Date() }: Needs) => {
  const service = createAuthService({
    ...createModules(db),
    now,
    inTransaction: (run) => db.$transaction((tx) => run(createModules(tx))),
  });

  return { router: createAuthRouter(createAuthController(service), createRequireSession(service)) };
};

// For the contract.
export { authPaths } from "./auth.schemas.js";
export { sessionCookieName } from "./session-cookie.js";
