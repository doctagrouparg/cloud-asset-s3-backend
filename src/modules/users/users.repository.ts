import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

export const createUsersRepository = (db: PrismaClient) => ({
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
});

export type UsersRepository = ReturnType<typeof createUsersRepository>;
