import { ValidationError } from "../../shared/errors/app-error.js";
import type { Action, AuditService } from "../audit/index.js";
import type { UsersService } from "../users/index.js";
import type { LoginAttempts } from "./login-attempts.js";
import type { Who } from "./who.js";

interface Needs {
  attempts: LoginAttempts;
  users: UsersService;
  audit: AuditService;
}

export const wrongPassword = () =>
  new ValidationError([{ field: "currentPassword", message: "No es tu contraseña actual" }]);

// To change how a person signs in, being in is not enough: it could be somebody who found their
// session open. The wrong ones count as attempts to sign in, and are recorded with that action.
export const createOwnPassword =
  ({ attempts, users, audit }: Needs) =>
  async (password: string, { user, actor }: Who, failure: Action) => {
    const { email } = user;
    const checked = await attempts.limit({ kind: "password", email, ip: actor.ip }, () =>
      users.findByPassword({ email, password }),
    );
    if (!checked.user) {
      await audit.record({ actor, action: failure, resourceId: user.id, projectId: null });
      throw wrongPassword();
    }
    return checked.account;
  };

export type CheckOwnPassword = ReturnType<typeof createOwnPassword>;
