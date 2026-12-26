import type { Db } from "../../lib/create-client.js";
import type { User } from "./users.schemas.js";

interface NewSuperAdmin {
  email: string;
  name: string;
  passwordHash: string;
}

export const createUsersRepository = (db: Db) => ({
  // If there is already one, it changes nothing and returns null.
  async createFirstSuperAdmin(data: NewSuperAdmin): Promise<User | null> {
    // Nobody else writes in the table until the transaction ends. Without it, two at the same time
    // would not see each other, and both would create theirs. Without a transaction, it fails.
    const lock = db.raw.sql`LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE`;
    await db.execute(lock.affectedCount().build());
    if (await db.orm.public.User.where({ role: "SUPER_ADMIN" }).first()) return null;

    return db.orm.public.User.select("id", "email", "name", "role").create({
      ...data,
      role: "SUPER_ADMIN",
    });
  },

  // The hash never leaves this module.
  findPasswordHash: (email: string) =>
    db.orm.public.User.whereUnique({ email }).select("id", "passwordHash").first(),

  findEnabled: (id: string): Promise<User | null> =>
    db.orm.public.User.where({ id, enabled: true }).select("id", "email", "name", "role").first(),

  setLastLogin: (id: string, lastLoginAt: Date) =>
    db.orm.public.User.where({ id }).updateAndCount({ lastLoginAt }),
});

export type UsersRepository = ReturnType<typeof createUsersRepository>;
