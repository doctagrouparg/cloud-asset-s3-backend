import { hash, randomBytes } from "node:crypto";
import {
  InvalidCodeError,
  NotFoundError,
  UnauthorizedError,
} from "../../shared/errors/app-error.js";
import { type PageQuery, toPageMeta, toRange } from "../../shared/pages.js";
import type { Actor, AuditService } from "../audit/index.js";
import type { Account, User, UsersService } from "../users/index.js";
import type { AuthRepository, Limits } from "./auth.repository.js";
import type { Credentials, OpenSession, PasswordChange } from "./auth.schemas.js";
import type { LoginAttempts } from "./login-attempts.js";
import type { MfaRepository } from "./mfa.repository.js";
import type { MfaCodes } from "./mfa-codes.js";
import type { MfaStep } from "./mfa-step.js";
import { type CheckOwnPassword, wrongPassword } from "./own-password.js";
import { actorOf, type Who } from "./who.js";

const minute = 60_000;
const hour = 60 * minute;

// How long a session lasts: without being used, and since the person signed in.
const maxIdle = 8 * hour;
export const maxAge = 7 * 24 * hour;

interface Modules {
  sessions: AuthRepository;
  mfa: MfaRepository;
  users: UsersService;
  audit: AuditService;
}

interface Needs extends Modules {
  attempts: LoginAttempts;
  checkOwnPassword: CheckOwnPassword;
  codes: MfaCodes;
  mfaStep: MfaStep;
  now: () => Date;
  // Runs it with the ones of one transaction: everything changes, or nothing.
  inTransaction: <Result>(run: (modules: Modules) => Promise<Result>) => Promise<Result>;
}

// Where the person signs in from.
interface Browser {
  ip: string | undefined;
  userAgent: string | undefined;
  // The one of its session, if it already had one.
  token: string | undefined;
}

// The token is long and random, so it does not need a slow hash like the ones of the passwords.
const hashOf = (token: string) => hash("sha256", token, "base64url");

const before = (time: Date, ms: number) => new Date(time.getTime() - ms);

const limitsAt = (time: Date): Limits => ({
  createdAt: before(time, maxAge),
  lastUsedAt: before(time, maxIdle),
});

// It does not say which one is wrong, or if the user is disabled.
const wrongCredentials = () => new UnauthorizedError("El correo o la contraseña no son correctos");

const noSession = () => new UnauthorizedError("Falta ingresar, o la sesión ya terminó");

const startAgain = () => new UnauthorizedError("Hay que volver a ingresar");

// The last thing of signing in, in a transaction.
async function openSession(
  { sessions, users, audit }: Modules,
  { user, account }: { user: User; account: Account },
  { token: oldToken, ...browser }: Browser,
  time: Date,
) {
  const token = randomBytes(32).toString("base64url");
  // The password changed after it was checked. That closed every session, and this would be one more.
  if (!(await users.setLastLogin(account, time))) throw startAgain();
  await sessions.deleteOld(user.id, limitsAt(time));
  if (oldToken) await sessions.delete(hashOf(oldToken));
  await sessions.create({
    ...browser,
    userId: user.id,
    tokenHash: hashOf(token),
    createdAt: time,
    lastUsedAt: time,
  });
  await audit.record({
    actor: actorOf(user, browser.ip),
    action: "user.logged_in",
    resourceId: user.id,
    projectId: null,
  });
  return { token, user };
}

export const createAuthService = ({
  sessions,
  mfa,
  users,
  audit,
  attempts,
  checkOwnPassword,
  codes,
  mfaStep,
  now,
  inTransaction,
}: Needs) => ({
  // With a second factor there is no session yet, only what verifyMfa() needs.
  async logIn(credentials: Credentials, browser: Browser) {
    const { email } = credentials;
    const { ip } = browser;
    const { user, account } = await attempts.limit({ kind: "password", email, ip }, () =>
      users.findByPassword(credentials),
    );
    if (!user) {
      await audit.record({
        // The email is only saved if somebody has it. If not, it could be anything.
        actor: account ? actorOf({ id: account.id, email }, ip) : { type: "USER", ip },
        action: "user.login_failed",
        resourceId: account?.id,
        projectId: null,
      });
      throw wrongCredentials();
    }

    if (await mfa.isOn(user.id)) return { mfaStep: mfaStep.start(account) };

    return inTransaction((modules) => openSession(modules, { user, account }, browser, now()));
  },

  // The second part of signing in. The step is the one that logIn() gave.
  async verifyMfa(code: string, step: string | undefined, browser: Browser) {
    const found = await mfaStep.find(step, users.findEnabledAccount);
    // Without a second factor any more, there is no code to write.
    if (!found || !(await mfa.isOn(found.user.id))) throw startAgain();

    const { user } = found;
    const { ip } = browser;
    const entry = { actor: actorOf(user, ip), resourceId: user.id, projectId: null };
    const session = await attempts.limit({ kind: "code", email: user.email, ip }, () =>
      // If the session cannot be opened, the code was not used.
      inTransaction(async (modules) => {
        const source = await codes.use(modules.mfa, user.id, code);
        if (!source) return { user: null };
        if (source === "recovery") {
          await modules.audit.record({ ...entry, action: "user.recovery_code_used" });
        }
        return openSession(modules, found, browser, now());
      }),
    );
    if (!session.user) {
      await audit.record({ ...entry, action: "user.mfa_failed" });
      throw new InvalidCodeError();
    }
    return session;
  },

  // Who is using that session. It looks for everything each time, so closing the session or disabling
  // the user counts from the next request.
  async findUser(token = "") {
    const tokenHash = hashOf(token);
    const time = now();
    const limits = limitsAt(time);
    const session = await sessions.find(tokenHash);
    const isOpen =
      session && session.createdAt > limits.createdAt && session.lastUsedAt > limits.lastUsedAt;

    if (!isOpen) throw noSession();
    const { userId } = session;
    const [user, hasMfa] = await Promise.all([users.findEnabled(userId), mfa.isOn(userId)]);
    if (!user) throw noSession();

    // Not in each request: that would be one more change in the database for each one.
    if (session.lastUsedAt < before(time, minute)) await sessions.setLastUse(tokenHash, time);
    return { user, hasMfa };
  },

  logOut: (token = "", actor: Actor) =>
    inTransaction(async ({ sessions, audit }) => {
      // Another request could have just closed it, and it is already in the audit log.
      if (!(await sessions.delete(hashOf(token)))) return;
      await audit.record({
        actor,
        action: "user.logged_out",
        resourceId: actor.id,
        projectId: null,
      });
    }),

  // The open ones of that person. The token is the one of who asks, to say which one it is.
  async listSessions(userId: string, token = "", query: PageQuery) {
    const limits = limitsAt(now());
    const [rows, total] = await Promise.all([
      sessions.listOpen(userId, limits, toRange(query)),
      sessions.countOpen(userId, limits),
    ]);
    if (total === 0) await users.checkExists(userId);

    const tokenHash = hashOf(token);
    const list = rows.map(
      ({ tokenHash: itsHash, createdAt, lastUsedAt, ...session }): OpenSession => ({
        ...session,
        createdAt: createdAt.toISOString(),
        lastUsedAt: lastUsedAt.toISOString(),
        current: itsHash === tokenHash,
      }),
    );
    return { sessions: list, meta: toPageMeta(total, query) };
  },

  // One of the own ones. It says if it was the one in use: that is the same as signing out.
  closeSession: (id: string, token = "", { user, actor }: Who) =>
    inTransaction(async ({ sessions, audit }) => {
      const closed = await sessions.deleteOneOpen(user.id, id, limitsAt(now()));
      // Also if it is of somebody else: the answer cannot say that it exists.
      if (!closed) throw new NotFoundError("La sesión no existe, o ya terminó");
      const wasCurrent = closed.tokenHash === hashOf(token);
      await audit.record({
        actor,
        action: wasCurrent ? "user.logged_out" : "user.sessions_closed",
        resourceId: user.id,
        projectId: null,
      });
      return wasCurrent;
    }),

  // All the ones of that person, who has to sign in again.
  closeSessions: (userId: string, actor: Actor) =>
    inTransaction(async ({ sessions, users, audit }) => {
      if (!(await sessions.deleteOpen(userId, limitsAt(now())))) {
        await users.checkExists(userId);
        return;
      }
      await audit.record({
        actor,
        action: "user.sessions_closed",
        resourceId: userId,
        projectId: null,
      });
    }),

  // It closes every session of that person, also the one that asks for it: whoever else was in is out.
  async changePassword({ currentPassword, newPassword }: PasswordChange, who: Who) {
    const { user, actor } = who;
    const account = await checkOwnPassword(currentPassword, who, "user.password_change_failed");

    await inTransaction(async ({ sessions, users, audit }) => {
      // Another change arrived first, and the current one is not that one any more.
      if (!(await users.setPassword(account, newPassword))) throw wrongPassword();
      await sessions.deleteAll(user.id);
      await audit.record({
        actor,
        action: "user.password_changed",
        resourceId: user.id,
        projectId: null,
      });
    });
  },
});

export type AuthService = ReturnType<typeof createAuthService>;
