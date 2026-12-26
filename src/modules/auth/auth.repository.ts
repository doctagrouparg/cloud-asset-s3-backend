import { or } from "@prisma/orm-postgres/orm-client";
import type { Db } from "../../lib/create-client.js";
import type { Range } from "../../shared/pages.js";

interface NewSession {
  userId: string;
  tokenHash: string;
  ip: string | undefined;
  userAgent: string | undefined;
  createdAt: Date;
  lastUsedAt: Date;
}

// A session is open if it was created and used after these two moments.
export interface Limits {
  createdAt: Date;
  lastUsedAt: Date;
}

const openOf = (db: Db, userId: string, { createdAt, lastUsedAt }: Limits) =>
  db.orm.public.Session.where({ userId })
    .where((session) => session.createdAt.gt(createdAt))
    .where((session) => session.lastUsedAt.gt(lastUsedAt));

export const createAuthRepository = (db: Db) => ({
  create: (data: NewSession) => db.orm.public.Session.create(data),

  find: (tokenHash: string) =>
    db.orm.public.Session.whereUnique({ tokenHash })
      .select("userId", "createdAt", "lastUsedAt")
      .first(),

  // From the newest to the oldest.
  listOpen: (userId: string, limits: Limits, { offset, limit }: Range) =>
    openOf(db, userId, limits)
      .select("id", "tokenHash", "ip", "userAgent", "createdAt", "lastUsedAt")
      .orderBy([(session) => session.createdAt.desc(), (session) => session.id.desc()])
      .offset(offset)
      .limit(limit)
      .all(),

  countOpen: async (userId: string, limits: Limits) =>
    (await openOf(db, userId, limits).aggregate((agg) => ({ total: agg.count() }))).total,

  // The next two do nothing when it is not there: somebody could have just closed it.
  setLastUse: (tokenHash: string, lastUsedAt: Date) =>
    db.orm.public.Session.where({ tokenHash }).updateAndCount({ lastUsedAt }),

  delete: (tokenHash: string) => db.orm.public.Session.where({ tokenHash }).deleteAndCount(),

  // Null if that person does not have an open one with that ID.
  deleteOneOpen: (userId: string, id: string, limits: Limits) =>
    openOf(db, userId, limits).where({ id }).select("tokenHash").deleteFirst(),

  deleteOpen: (userId: string, limits: Limits) => openOf(db, userId, limits).deleteAndCount(),

  deleteAll: (userId: string) => db.orm.public.Session.where({ userId }).deleteAndCount(),

  deleteOld: (userId: string, { createdAt, lastUsedAt }: Limits) =>
    db.orm.public.Session.where({ userId })
      .where((session) => or(session.createdAt.lte(createdAt), session.lastUsedAt.lte(lastUsedAt)))
      .deleteAndCount(),
});

export type AuthRepository = ReturnType<typeof createAuthRepository>;
