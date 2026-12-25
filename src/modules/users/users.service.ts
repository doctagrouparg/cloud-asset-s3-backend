import { ConflictError } from "../../shared/errors/app-error.js";
import { checkPassword, hashPassword } from "./passwords.js";
import type { UsersRepository } from "./users.repository.js";
import type { NewUser } from "./users.schemas.js";

export const createUsersService = (repository: UsersRepository) => ({
  // Only the command create-admin uses it. The rest of the users are created by another user.
  async createFirstSuperAdmin({ password, ...user }: NewUser) {
    const passwordHash = await hashPassword(password);
    if (!(await repository.createFirstSuperAdmin({ ...user, passwordHash }))) {
      throw new ConflictError("Ya hay un SUPER_ADMIN, y este comando sólo crea el primero");
    }
  },

  // Who has that email and that password, if they can sign in. When nobody has that email it takes
  // the same time: if not, anybody could find out who is registered.
  async findByPassword({ email, password }: { email: string; password: string }) {
    const found = await repository.findPasswordHash(email);
    const isRight = await checkPassword(password, found?.passwordHash);
    return found && isRight ? repository.findEnabled(found.id) : null;
  },

  findEnabled: repository.findEnabled,
  setLastLogin: repository.setLastLogin,
});

export type UsersService = ReturnType<typeof createUsersService>;
