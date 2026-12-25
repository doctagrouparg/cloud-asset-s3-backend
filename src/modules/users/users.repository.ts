import type { Prisma } from "../../generated/prisma/client.js";
import type { User } from "./users.schemas.js";

export const createUsersRepository = (db: Prisma.TransactionClient) => ({
  // Returns whether it created it. If there is already one, it changes nothing.
  createFirstSuperAdmin: (data: Omit<Prisma.UserCreateInput, "role">) =>
    db.$transaction(async (tx) => {
      // Nobody else writes in the table until this ends. Without it, two at the same time would not
      // see each other, and both would create theirs.
      await tx.$executeRaw`LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE`;
      if (await tx.user.findFirst({ where: { role: "SUPER_ADMIN" } })) return false;

      await tx.user.create({ data: { ...data, role: "SUPER_ADMIN" } });
      return true;
    }),

  // The hash never leaves this module.
  findPasswordHash: (email: string) =>
    db.user.findUnique({ where: { email }, select: { id: true, passwordHash: true } }),

  findEnabled: (id: string): Promise<User | null> =>
    db.user.findUnique({
      where: { id, enabled: true },
      select: { id: true, email: true, name: true, role: true },
    }),

  setLastLogin: (id: string, lastLoginAt: Date) =>
    db.user.update({ where: { id }, data: { lastLoginAt }, select: { id: true } }),
});

export type UsersRepository = ReturnType<typeof createUsersRepository>;
