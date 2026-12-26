import { hash } from "node:crypto";
import { generateSecret, generateURI, verifySync } from "otplib";
import type { Encryption } from "../../shared/encryption.js";
import { ConflictError, ValidationError } from "../../shared/errors/app-error.js";
import type { AuditService } from "../audit/index.js";
import type { User } from "../users/index.js";
import type { Who } from "./auth.service.js";
import type { MfaRepository } from "./mfa.repository.js";

// A code changes every 30 seconds. The one before and the one after are good too, because the clock of
// a phone is not always on time.
const epochTolerance = 30;

const recoveryCodeCount = 10;

// 16 letters and numbers, in groups of 4. Nobody can try all of them, not even with the database, so
// they do not need a slow hash like the ones of the passwords.
const createRecoveryCode = () => generateSecret({ length: 10 }).replace(/.{4}(?=.)/g, "$&-");
const hashOf = (recoveryCode: string) => hash("sha256", recoveryCode, "base64url");

const alreadyOn = () => new ConflictError("El segundo factor ya está activado");

interface Needs {
  mfa: MfaRepository;
  encryption: Encryption;
  // The name that the application of the codes shows.
  issuer: string;
  now: () => Date;
  inTransaction: <Result>(
    run: (modules: { mfa: MfaRepository; audit: AuditService }) => Promise<Result>,
  ) => Promise<Result>;
}

export const createMfaService = ({ mfa, encryption, issuer, now, inTransaction }: Needs) => ({
  // Gives the secret for the application of the codes. Starting again gives another one, and the one
  // before stops working.
  async setUp({ id, email }: User) {
    const secret = generateSecret();
    if (!(await mfa.start(id, encryption.encrypt(secret, id)))) throw alreadyOn();
    return { secret, uri: generateURI({ issuer, label: email, secret }) };
  },

  // The first code says that the application has the secret. Without it, whoever made a mistake could
  // not sign in any more.
  async confirm(code: string, { user, actor }: Who) {
    const found = await mfa.find(user.id);
    if (!found) throw new ConflictError("Primero hay que empezar a activar el segundo factor");
    if (found.enabledAt) throw alreadyOn();

    const { valid } = verifySync({
      secret: encryption.decrypt(found.encryptedSecret, user.id),
      token: code,
      epoch: now().getTime() / 1_000,
      epochTolerance,
    });
    if (!valid) throw new ValidationError([{ field: "code", message: "El código no es correcto" }]);

    const recoveryCodes = Array.from({ length: recoveryCodeCount }, createRecoveryCode);
    await inTransaction(async ({ mfa, audit }) => {
      const data = { enabledAt: now(), recoveryCodeHashes: recoveryCodes.map(hashOf) };
      if (!(await mfa.enable(found, data))) {
        throw new ConflictError(
          "El segundo factor cambió mientras tanto: cargá la página de nuevo",
        );
      }
      await audit.record({
        actor,
        action: "user.mfa_enabled",
        resourceId: user.id,
        projectId: null,
      });
    });
    // The only time that they can be seen.
    return { recoveryCodes };
  },
});

export type MfaService = ReturnType<typeof createMfaService>;
