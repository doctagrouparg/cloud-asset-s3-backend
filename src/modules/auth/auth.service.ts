import { hash, randomBytes } from "node:crypto";
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "../../shared/errors/app-error.js";
import { type PageQuery, toPageMeta, toRange } from "../../shared/pages.js";
import type { Actor, AuditService } from "../audit/index.js";
import type { User, UsersService } from "../users/index.js";
import type { AuthRepository, Limits } from "./auth.repository.js";
import type { Credentials, OpenSession, PasswordChange } from "./auth.schemas.js";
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
  inTransaction: <Result>(run: (modules: Modules) => Promise<Result>) => Promise<Result>;
}

// Where the person signs in from.
interface Browser {
  ip: string | undefined;
  userAgent: string | undefined;
  // The one of its session, if it already had one.
  token: string | undefined;
}

// Who is signed in, as allow() leaves it.
export interface Who {
  user: User;
  actor: Actor;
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

const wrongPassword = () =>
  new ValidationError([{ field: "currentPassword", message: "No es tu contraseña actual" }]);

// For when there are no sessions: it could be because nobody has that ID.
const checkUser = async (users: UsersService, id: string) => {
  if (!(await users.exists(id))) throw new NotFoundError("El usuario no existe");
};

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
    const { user, account } = await attempts.limit({ email, ip }, () =>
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

    const token = randomBytes(32).toString("base64url");
    const time = now();
    await inTransaction(async ({ sessions, users, audit }) => {
      // The password changed after it was checked. That closed every session, and this would be one more.
      if (!(await users.setLastLogin(account, time))) throw wrongCredentials();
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
    const limits = limitsAt(time);
    const session = await sessions.find(tokenHash);
    const isOpen =
      session && session.createdAt > limits.createdAt && session.lastUsedAt > limits.lastUsedAt;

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

  // The open ones of that person. The token is the one of who asks, to say which one it is.
  async listSessions(userId: string, token = "", query: PageQuery) {
    const limits = limitsAt(now());
    const [rows, total] = await Promise.all([
      sessions.listOpen(userId, limits, toRange(query)),
      sessions.countOpen(userId, limits),
    ]);
    if (total === 0) await checkUser(users, userId);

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
        await checkUser(users, userId);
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
  async changePassword({ currentPassword, newPassword }: PasswordChange, { user, actor }: Who) {
    const { email } = user;
    const entry = { actor, resourceId: user.id, projectId: null };
    const checked = await attempts.limit({ email, ip: actor.ip }, () =>
      users.findByPassword({ email, password: currentPassword }),
    );
    if (!checked.user) {
      await audit.record({ ...entry, action: "user.password_change_failed" });
      throw wrongPassword();
    }

    await inTransaction(async ({ sessions, users, audit }) => {
      // Another change arrived first, and the current one is not that one any more.
      if (!(await users.setPassword(checked.account, newPassword))) throw wrongPassword();
      await sessions.deleteAll(user.id);
      await audit.record({ ...entry, action: "user.password_changed" });
    });
  },
});

export type AuthService = ReturnType<typeof createAuthService>;
