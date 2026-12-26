import { generateSecret, generateURI } from "otplib";
import type { Encryption } from "../../shared/encryption.js";
import { ConflictError, ValidationError } from "../../shared/errors/app-error.js";
import type { AuditService } from "../audit/index.js";
import type { MfaRepository } from "./mfa.repository.js";
import { hashOf, type MfaCodes } from "./mfa-codes.js";
import type { CheckOwnPassword } from "./own-password.js";
import type { Who } from "./who.js";

const recoveryCodeCount = 10;

// 16 letters and numbers.
const createRecoveryCode = () => generateSecret({ length: 10 });
// In groups of 4, to copy it by hand.
const toGroups = (recoveryCode: string) => recoveryCode.replace(/.{4}(?=.)/g, "$&-");

const alreadyOn = () => new ConflictError("El segundo factor ya está activado");

interface Needs {
  mfa: MfaRepository;
  encryption: Encryption;
  codes: MfaCodes;
  checkOwnPassword: CheckOwnPassword;
  // The name that the application of the codes shows.
  issuer: string;
  now: () => Date;
  inTransaction: <Result>(
    run: (modules: { mfa: MfaRepository; audit: AuditService }) => Promise<Result>,
  ) => Promise<Result>;
}

export const createMfaService = ({
  mfa,
  encryption,
  codes,
  checkOwnPassword,
  issuer,
  now,
  inTransaction,
}: Needs) => ({
  // Gives the secret for the application of the codes. Starting again gives another one, and the one
  // before stops working.
  async setUp(currentPassword: string, who: Who) {
    await checkOwnPassword(currentPassword, who, "user.mfa_setup_failed");
    const { id, email } = who.user;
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

    const lastTimeStep = codes.findTimeStep(found, code);
    if (lastTimeStep === null) {
      throw new ValidationError([{ field: "code", message: "El código no es correcto" }]);
    }

    const recoveryCodes = Array.from({ length: recoveryCodeCount }, createRecoveryCode);
    await inTransaction(async ({ mfa, audit }) => {
      const recoveryCodeHashes = recoveryCodes.map(hashOf);
      const data = { enabledAt: now(), recoveryCodeHashes, lastTimeStep };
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
    return { recoveryCodes: recoveryCodes.map(toGroups) };
  },
});

export type MfaService = ReturnType<typeof createMfaService>;
