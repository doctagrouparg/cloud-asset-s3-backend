import { hash } from "node:crypto";
import { verifySync } from "otplib";
import type { Encryption } from "../../shared/encryption.js";
import type { MfaRepository } from "./mfa.repository.js";

// A code changes every 30 seconds. The one before and the one after are good too, because the clock of
// a phone is not always on time.
const epochTolerance = 30;

// A recovery code is long and random. Nobody can try all of them, not even with the database, so it
// does not need a slow hash like the ones of the passwords.
export const hashOf = (recoveryCode: string) => hash("sha256", recoveryCode, "base64url");

interface Needs {
  encryption: Encryption;
  now: () => Date;
}

export const createMfaCodes = ({ encryption, now }: Needs) => {
  // Which one it is, counting them from 1970. Null if it is not one of this moment.
  const findTimeStep = (
    { userId, encryptedSecret }: { userId: string; encryptedSecret: string },
    code: string,
  ) => {
    const result = verifySync({
      secret: encryption.decrypt(encryptedSecret, userId),
      token: code,
      epoch: now().getTime() / 1_000,
      epochTolerance,
    });
    return result.valid && "timeStep" in result ? result.timeStep : null;
  };

  return {
    findTimeStep,

    // Says where the code came from, or null if it is not good. If it is, it does not work again. The
    // recovery ones come without dashes.
    async use(mfa: MfaRepository, userId: string, code: string) {
      const found = await mfa.find(userId);
      if (!found) return null;
      if (!/^\d{6}$/.test(code)) {
        return (await mfa.useRecoveryCode(userId, hashOf(code))) ? "recovery" : null;
      }
      const timeStep = findTimeStep(found, code);
      if (timeStep === null) return null;
      return (await mfa.useTimeStep(userId, timeStep)) ? "application" : null;
    },
  };
};

export type MfaCodes = ReturnType<typeof createMfaCodes>;
