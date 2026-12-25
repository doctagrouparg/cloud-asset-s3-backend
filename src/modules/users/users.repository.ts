import type { Db } from "../../lib/create-client.js";
import type { User } from "./users.schemas.js";

interface NewSuperAdmin {
  email: string;
  name: string;
  passwordHash: string;
}

export const createUsersRepository = (db: Db) => ({
  // Returns whether it created it. If there is already one, it changes nothing.
  createFirstSuperAdmin: (data: NewSuperAdmin) =>
    db.transaction(async (tx) => {
      // Nobody else writes in the table until this ends. Without it, two at the same time would not
      // see each other, and both would create theirs.
      const lock = tx.raw.sql`LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE`;
      await tx.execute(lock.affectedCount().build());
      if (await tx.orm.public.User.where({ role: "SUPER_ADMIN" }).first()) return false;

      await tx.orm.public.User.create({ ...data, role: "SUPER_ADMIN" });
      return true;
    }),

  // The hash never leaves this module.
  findPasswordHash: (email: string) =>
    db.orm.public.User.whereUnique({ email }).select("id", "passwordHash").first(),

  findEnabled: (id: string): Promise<User | null> =>
    db.orm.public.User.where({ id, enabled: true }).select("id", "email", "name", "role").first(),

  setLastLogin: (id: string, lastLoginAt: Date) =>
    db.orm.public.User.where({ id }).updateAndCount({ lastLoginAt }),
});

export type UsersRepository = ReturnType<typeof createUsersRepository>;
