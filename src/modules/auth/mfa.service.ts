import { generateSecret, generateURI } from "otplib";
import type { Encryption } from "../../shared/encryption.js";
import { ConflictError, ValidationError } from "../../shared/errors/app-error.js";
import type { AuditService } from "../audit/index.js";
import { needsMfa, type UsersService } from "../users/index.js";
import type { AuthRepository } from "./auth.repository.js";
import type { MfaDisabling } from "./auth.schemas.js";
import type { LoginAttempts } from "./login-attempts.js";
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

interface Modules {
  mfa: MfaRepository;
  sessions: AuthRepository;
  users: UsersService;
  audit: AuditService;
}

interface Needs extends Pick<Modules, "mfa" | "audit"> {
  attempts: LoginAttempts;
  encryption: Encryption;
  codes: MfaCodes;
  checkOwnPassword: CheckOwnPassword;
  // The name that the application of the codes shows.
  issuer: string;
  now: () => Date;
  inTransaction: <Result>(run: (modules: Modules) => Promise<Result>) => Promise<Result>;
}

export const createMfaService = ({
  mfa,
  audit,
  attempts,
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

  async disable({ currentPassword, code }: MfaDisabling, who: Who) {
    const { user, actor, hasMfa } = who;
    if (needsMfa[user.role]) {
      throw new ConflictError("Tu rol necesita el segundo factor: no se puede desactivar");
    }
    if (!hasMfa) throw new ConflictError("El segundo factor no está activado");

    const entry = { actor, resourceId: user.id, projectId: null };
    await checkOwnPassword(currentPassword, who, "user.mfa_disable_failed");
    const checked = await attempts.limit({ kind: "code", email: user.email, ip: actor.ip }, () =>
      inTransaction(async ({ mfa, audit }) => {
        if (!(await codes.use(mfa, user.id, code))) return { user: null };
        await mfa.turnOff(user.id);
        await audit.record({ ...entry, action: "user.mfa_disabled" });
        return { user };
      }),
    );
    if (!checked.user) {
      await audit.record({ ...entry, action: "user.mfa_disable_failed" });
      throw new ValidationError([
        { field: "code", message: "El código no es correcto, o ya se usó" },
      ]);
    }
  },

  // For whoever has neither their phone nor their recovery codes. They sign in with the password alone,
  // and turn it on again if their role needs it.
  async reset(userId: string, { user, actor }: Who) {
    // To turn off the own one the code is needed. Without this, whoever has the password and finds a
    // session open would not need it.
    if (userId === user.id) {
      throw new ConflictError("El tuyo lo tiene que reiniciar otro administrador");
    }
    await inTransaction(async ({ mfa, sessions, users, audit }) => {
      if (!(await mfa.turnOff(userId))) return users.checkExists(userId);
      await sessions.deleteAll(userId);
      await audit.record({ actor, action: "user.mfa_reset", resourceId: userId, projectId: null });
    });
  },
});

export type MfaService = ReturnType<typeof createMfaService>;
