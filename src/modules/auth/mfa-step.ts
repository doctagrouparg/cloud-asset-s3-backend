import { z } from "zod";
import type { Account } from "../users/index.js";
import { isSame, sign } from "./signatures.js";

// How long a person has to write the code, since they wrote the password.
export const mfaStepAge = 5 * 60_000;

interface Needs {
  sessionSecret: string;
  now: () => Date;
}

// Says that whoever has it wrote the password of that account. Nothing is saved: the signature is
// enough, and it also has the hash of the password, so changing it ends this too.
export const createMfaStep = ({ sessionSecret, now }: Needs) => {
  const signatureOf = ({ id, passwordHash }: Account, expiresAt: string) =>
    sign(sessionSecret, JSON.stringify(["mfa-step", id, expiresAt, passwordHash]));

  return {
    start(account: Account) {
      const expiresAt = `${now().getTime() + mfaStepAge}`;
      return [account.id, expiresAt, signatureOf(account, expiresAt)].join(".");
    },

    // Whose it is, as "findAccount" says it, or null if it is not good any more.
    async find<Found extends { account: Account }>(
      step: string | undefined,
      findAccount: (id: string) => Promise<Found | null>,
    ) {
      const [id = "", expiresAt = "", signature = ""] = step?.split(".") ?? [];
      if (!z.uuid().safeParse(id).success || !(Number(expiresAt) > now().getTime())) return null;
      const found = await findAccount(id);
      return found && isSame(signature, signatureOf(found.account, expiresAt)) ? found : null;
    },
  };
};

export type MfaStep = ReturnType<typeof createMfaStep>;
