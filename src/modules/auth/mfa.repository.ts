import { or } from "@prisma/orm-postgres/orm-client";
import { isStructuredError } from "@prisma/orm-postgres/runtime";
import type { Db } from "../../lib/create-client.js";

export const createMfaRepository = (db: Db) => ({
  isOn: async (userId: string) =>
    Boolean(
      await db.orm.public.UserMfa.where({ userId })
        .where((mfa) => mfa.enabledAt.isNotNull())
        .select("userId")
        .first(),
    ),

  find: (userId: string) =>
    db.orm.public.UserMfa.where({ userId })
      .select("userId", "encryptedSecret", "enabledAt")
      .first(),

  // It replaces the one that was never confirmed. If it is already on, it changes nothing and says no.
  async start(userId: string, encryptedSecret: string) {
    try {
      await db.orm.public.UserMfa.where({ enabledAt: null }).upsert({
        create: { userId, encryptedSecret, recoveryCodeHashes: [], enabledAt: null },
        update: { encryptedSecret },
        conflictOn: ["userId"],
      });
      return true;
    } catch (error) {
      // This is how Prisma says that the row is there, but the filter leaves it out.
      if (isStructuredError(error) && error.code === "ORM.ARGUMENT_INVALID") return false;
      throw error;
    }
  },

  // It does nothing if the secret is not the one that was checked, or if it is already on: another
  // request could have arrived first.
  enable: (
    { userId, encryptedSecret }: { userId: string; encryptedSecret: string },
    data: { enabledAt: Date; recoveryCodeHashes: string[]; lastTimeStep: number },
  ) =>
    db.orm.public.UserMfa.where({ userId, encryptedSecret, enabledAt: null }).updateAndCount(data),

  // The next two do nothing if that code was already used. Two requests can arrive with the same one, so
  // it is looked at and changed at once.
  useTimeStep: (userId: string, lastTimeStep: number) =>
    db.orm.public.UserMfa.where({ userId })
      .where((mfa) => or(mfa.lastTimeStep.isNull(), mfa.lastTimeStep.lt(lastTimeStep)))
      .updateAndCount({ lastTimeStep }),

  // It says no if it was not on.
  turnOff: (userId: string) =>
    db.orm.public.UserMfa.where({ userId })
      .where((mfa) => mfa.enabledAt.isNotNull())
      .deleteAndCount(),

  async useRecoveryCode(userId: string, hash: string) {
    const change = db.raw.sql`UPDATE "UserMfa"
      SET "recoveryCodeHashes" = array_remove("recoveryCodeHashes", ${hash})
      WHERE "userId" = ${userId} AND ${hash} = ANY("recoveryCodeHashes")`;
    const { affectedRows } = await db.execute(change.affectedCount().build());
    return affectedRows;
  },
});

export type MfaRepository = ReturnType<typeof createMfaRepository>;
