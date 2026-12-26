import type { Db } from "../../lib/create-client.js";
import { createAuditModule } from "../audit/index.js";
import { createUsersRepository } from "./users.repository.js";
import { createUsersService } from "./users.service.js";

export const createUsersModule = ({ db }: { db: Db }) => ({
  service: createUsersService({
    repository: createUsersRepository(db),
    inTransaction: (run) =>
      db.transaction((tx) =>
        run({
          repository: createUsersRepository(tx),
          audit: createAuditModule({ db: tx }).service,
        }),
      ),
  }),
});

export { needsMfa, permissionsOf } from "./roles.js";
export type { Account } from "./users.repository.js";
export {
  emailSchema,
  newUserSchema,
  passwordSchema,
  type User,
  userSchema,
} from "./users.schemas.js";
export type { UsersService } from "./users.service.js";
