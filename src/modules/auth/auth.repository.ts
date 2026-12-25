import type { Prisma } from "../../generated/prisma/client.js";

export const createAuthRepository = (db: Prisma.TransactionClient) => ({
  create: (data: Prisma.SessionUncheckedCreateInput) =>
    db.session.create({ data, select: { id: true } }),

  find: (tokenHash: string) =>
    db.session.findUnique({
      where: { tokenHash },
      select: { userId: true, createdAt: true, lastUsedAt: true },
    }),

  // The next two do nothing when it is not there: somebody could have just closed it.
  setLastUse: (tokenHash: string, lastUsedAt: Date) =>
    db.session.updateMany({ where: { tokenHash }, data: { lastUsedAt } }),

  delete: (tokenHash: string) => db.session.deleteMany({ where: { tokenHash } }),

  deleteOld: (userId: string, { createdAt, lastUsedAt }: { createdAt: Date; lastUsedAt: Date }) =>
    db.session.deleteMany({
      where: {
        userId,
        OR: [{ createdAt: { lte: createdAt } }, { lastUsedAt: { lte: lastUsedAt } }],
      },
    }),
});

export type AuthRepository = ReturnType<typeof createAuthRepository>;
