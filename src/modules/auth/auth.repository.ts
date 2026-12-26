import { or } from "@prisma/orm-postgres/orm-client";
import type { Db } from "../../lib/create-client.js";

interface NewSession {
  userId: string;
  tokenHash: string;
  ip: string | undefined;
  userAgent: string | undefined;
  createdAt: Date;
  lastUsedAt: Date;
}

export const createAuthRepository = (db: Db) => ({
  create: (data: NewSession) => db.orm.public.Session.create(data),

  find: (tokenHash: string) =>
    db.orm.public.Session.whereUnique({ tokenHash })
      .select("userId", "createdAt", "lastUsedAt")
      .first(),

  // The next two do nothing when it is not there: somebody could have just closed it.
  setLastUse: (tokenHash: string, lastUsedAt: Date) =>
    db.orm.public.Session.where({ tokenHash }).updateAndCount({ lastUsedAt }),

  delete: (tokenHash: string) => db.orm.public.Session.where({ tokenHash }).deleteAndCount(),

  deleteAll: (userId: string) => db.orm.public.Session.where({ userId }).deleteAndCount(),

  deleteOld: (userId: string, { createdAt, lastUsedAt }: { createdAt: Date; lastUsedAt: Date }) =>
    db.orm.public.Session.where({ userId })
      .where((session) => or(session.createdAt.lte(createdAt), session.lastUsedAt.lte(lastUsedAt)))
      .deleteAndCount(),
});

export type AuthRepository = ReturnType<typeof createAuthRepository>;
