import { isStructuredError } from "@prisma/orm-postgres/runtime";
import type { Db } from "../../lib/create-client.js";

export const createMfaRepository = (db: Db) => ({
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
    data: { enabledAt: Date; recoveryCodeHashes: string[] },
  ) =>
    db.orm.public.UserMfa.where({ userId, encryptedSecret, enabledAt: null }).updateAndCount(data),
});

export type MfaRepository = ReturnType<typeof createMfaRepository>;
