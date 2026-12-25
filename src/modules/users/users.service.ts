import { ConflictError } from "../../shared/errors/app-error.js";
import { hashPassword } from "./passwords.js";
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
});
