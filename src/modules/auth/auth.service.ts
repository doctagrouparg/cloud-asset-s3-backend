import { hash, randomBytes } from "node:crypto";
import { UnauthorizedError } from "../../shared/errors/app-error.js";
import type { Actor, AuditService } from "../audit/index.js";
import type { UsersService } from "../users/index.js";
import type { AuthRepository } from "./auth.repository.js";
import type { Credentials } from "./auth.schemas.js";
import type { LoginAttempts } from "./login-attempts.js";

const minute = 60_000;
const hour = 60 * minute;

// How long a session lasts: without being used, and since the person signed in.
const maxIdle = 8 * hour;
export const maxAge = 7 * 24 * hour;

interface Modules {
  sessions: AuthRepository;
  users: UsersService;
  audit: AuditService;
}

interface Needs extends Modules {
  attempts: LoginAttempts;
  now: () => Date;
  // Runs it with the ones of one transaction: everything changes, or nothing.
  inTransaction: (run: (modules: Modules) => Promise<void>) => Promise<void>;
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

// Who the audit log says that it was.
export const actorOf = ({ id, email }: { id: string; email: string }, ip?: string): Actor => ({
  type: "USER",
  id,
  name: email,
  ip,
});

export const createAuthService = ({
  sessions,
  users,
  audit,
  attempts,
  now,
  inTransaction,
}: Needs) => ({
  async logIn(credentials: Credentials, { token: oldToken, ...browser }: Browser) {
    const { email } = credentials;
    const { ip } = browser;
    let userId: string | undefined;
    const user = await attempts.limit({ email, ip }, async () => {
      const found = await users.findByPassword(credentials);
      userId = found.userId;
      return found.user;
    });
    if (!user) {
      await audit.record({
        // The email is only saved if somebody has it. If not, it could be anything.
        actor: userId ? actorOf({ id: userId, email }, ip) : { type: "USER", ip },
        action: "user.login_failed",
        resourceId: userId,
        projectId: null,
      });
      // It does not say which one is wrong, or if the user is disabled.
      throw new UnauthorizedError("El correo o la contraseña no son correctos");
    }

    const token = randomBytes(32).toString("base64url");
    const time = now();
    await inTransaction(async ({ sessions, users, audit }) => {
      await users.setLastLogin(user.id, time);
      await sessions.deleteOld(user.id, {
        createdAt: before(time, maxAge),
        lastUsedAt: before(time, maxIdle),
      });
      if (oldToken) await sessions.delete(hashOf(oldToken));
      await sessions.create({
        ...browser,
        userId: user.id,
        tokenHash: hashOf(token),
        createdAt: time,
        lastUsedAt: time,
      });
      await audit.record({
        actor: actorOf(user, ip),
        action: "user.logged_in",
        resourceId: user.id,
        projectId: null,
      });
    });
    return { token, user };
  },

  // Who is using that session. It looks for both each time, so closing the session or disabling the
  // user counts from the next request.
  async findUser(token = "") {
    const tokenHash = hashOf(token);
    const time = now();
    const session = await sessions.find(tokenHash);
    const isOpen =
      session &&
      session.createdAt > before(time, maxAge) &&
      session.lastUsedAt > before(time, maxIdle);

    const user = isOpen && (await users.findEnabled(session.userId));
    if (!user) throw new UnauthorizedError("Falta ingresar, o la sesión ya terminó");

    // Not in each request: that would be one more change in the database for each one.
    if (session.lastUsedAt < before(time, minute)) await sessions.setLastUse(tokenHash, time);
    return user;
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
});

export type AuthService = ReturnType<typeof createAuthService>;
