import { ConflictError, NotFoundError } from "../../shared/errors/app-error.js";
import { type AuditService, system } from "../audit/index.js";
import { checkPassword, hashPassword } from "./passwords.js";
import type { Account, UsersRepository } from "./users.repository.js";
import type { NewUser } from "./users.schemas.js";

interface Needs {
  repository: UsersRepository;
  // Runs it with the two of one transaction: everything changes, or nothing.
  inTransaction: (
    run: (modules: { repository: UsersRepository; audit: AuditService }) => Promise<void>,
  ) => Promise<void>;
}

export const createUsersService = ({ repository, inTransaction }: Needs) => ({
  // Only the command create-admin uses it. The rest of the users are created by another user.
  async createFirstSuperAdmin({ password, ...user }: NewUser) {
    const passwordHash = await hashPassword(password);
    await inTransaction(async ({ repository, audit }) => {
      const created = await repository.createFirstSuperAdmin({ ...user, passwordHash });
      if (!created) {
        throw new ConflictError("Ya hay un SUPER_ADMIN, y este comando sólo crea el primero");
      }
      const { id, email, name, role } = created;
      await audit.record({
        actor: system,
        action: "user.created",
        resourceId: id,
        projectId: null,
        changes: { email: { to: email }, name: { to: name }, role: { to: role } },
      });
    });
  },

  // Who has that email and that password, if they can sign in. If they cannot, account is still who
  // has that email, for the audit log. When nobody has it, it takes the same time: if not, anybody
  // could find out who is registered.
  async findByPassword({ email, password }: { email: string; password: string }) {
    const account = await repository.findAccount(email);
    const isRight = await checkPassword(password, account?.passwordHash);
    const user = account && isRight ? await repository.findEnabled(account.id) : null;
    return user && account ? { user, account } : { user: null, account };
  },

  // The same, for whoever already wrote the password.
  async findEnabledAccount(id: string) {
    const found = await repository.findEnabledWithPassword(id);
    if (!found) return null;
    const { passwordHash, ...user } = found;
    return { user, account: { id, passwordHash } };
  },

  findEnabled: repository.findEnabled,

  // For what is done to a user. When there was nothing to change, it could be because nobody has that ID.
  async checkExists(id: string) {
    if (!(await repository.exists(id))) throw new NotFoundError("El usuario no existe");
  },

  setLastLogin: repository.setLastLogin,

  setPassword: async (account: Account, password: string) =>
    repository.setPasswordHash(account, await hashPassword(password)),
});

export type UsersService = ReturnType<typeof createUsersService>;
