import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { Router } from "express";
import { Redis } from "ioredis";
import { generateSync } from "otplib";
import { expect, inject, onTestFinished, vi } from "vitest";
import { platformLimitsSchema } from "../src/config/platform-limits.js";
import type { Db } from "../src/lib/create-client.js";
import { createAuthModule } from "../src/modules/auth/index.js";
import { hashPassword } from "../src/modules/users/passwords.js";
import { needsMfa, type Role } from "../src/modules/users/roles.js";
import type { Allow } from "../src/shared/access.js";
import type { ErrorDetail } from "../src/shared/errors/app-error.js";
import { logger } from "../src/shared/logger.js";
import { createMigratedDatabase } from "./database.js";
import { localEnv } from "./program.js";

for (const [name, value] of Object.entries(localEnv())) vi.stubEnv(name, value);
const { createApp, createRoutes } = await import("../src/app.js");

export { createApp, createRoutes };

// Without its lines, the ones of the tests can be read.
logger.level = "silent";

export const adminUrl = "http://admin.localhost";
export const createSettings = () => ({
  adminUrl,
  appEnv: "local",
  sessionSecret: randomUUID(),
  encryptionKey: randomBytes(32),
  // The ones that the programs have if nobody sets others.
  platformLimits: platformLimitsSchema.parse({}),
});

interface Options {
  redisUrl?: string;
  appEnv?: string | undefined;
  // Adds the routes of the test to the real ones.
  addRoutes?: (routes: Router, allow: Allow) => void;
}

// The real API, with its own database, its own part of Redis and a clock that only moves when the
// test says so.
export async function startApi({
  redisUrl = inject("redisUrl"),
  appEnv = "local",
  addRoutes,
}: Options = {}) {
  const { db, ownerUrl } = await createMigratedDatabase();
  const keyPrefix = `test-${randomUUID()}:`;
  // With the time limit of src/lib/redis.ts.
  const redis = new Redis(redisUrl, { keyPrefix, commandTimeout: 2_000 });
  // One test turns it off.
  redis.on("error", () => {});
  onTestFinished(() => redis.disconnect());
  await once(redis, "ready");

  let time = Date.parse("2026-12-25T12:00:00Z");
  const now = () => new Date(time);
  const needs = { db, redis, now, ...createSettings(), appEnv };
  const routes = createRoutes(needs);
  addRoutes?.(routes, createAuthModule(needs).allow);
  const server = createApp(routes).listen(0);
  onTestFinished(() => {
    server.close();
  });
  await once(server, "listening");

  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  const wait = ({ hours = 0, minutes = 0 }) => {
    time += (hours * 60 + minutes) * 60_000;
  };
  // What the application of a phone shows. "seconds" is how much its clock is ahead.
  const codeOf = (secret: string, seconds = 0) =>
    generateSync({ secret, epoch: time / 1_000 + seconds });
  return { db, ownerUrl, redis, url, wait, now, codeOf };
}

export const cookieName = "__Host-cloud_asset_s3_session";
export const mfaCookieName = "__Host-cloud_asset_s3_mfa_session";
export const password = "una-buena-clave";
export const passwordHash = await hashPassword(password);
export const ana = { email: "ana@ejemplo.test", name: "Ana", role: "VIEWER" } as const;
export const eva = { ...ana, email: "eva@ejemplo.test", name: "Eva" };

export const createUser = (db: Db, user: { email: string; name: string; role: Role } = ana) =>
  db.orm.public.User.create({ ...user, passwordHash });

type Headers = Record<string, string | undefined>;
interface Answer {
  data?: {
    user?: object;
    permissions?: string[];
    csrfToken?: string;
    secret?: string;
    uri?: string;
    recoveryCodes?: string[];
    mfaRequired?: true;
    mfa?: object;
  } | null;
  error?: { code: string; message: string; requestId: string; details?: ErrorDetail[] };
}

// Sends requests as the dashboard would in a browser. It keeps the cookies and the CSRF token, and
// sends them back. A header that is undefined is not sent.
export const openBrowser = (url: string, cookies = "", csrfToken?: string) => {
  const jar = new Map(
    cookies
      .split("; ")
      .filter(Boolean)
      .map((it) => it.split("=") as [string, string]),
  );
  const cookie = () => Array.from(jar, (it) => it.join("=")).join("; ") || undefined;

  const send = async (method: string, path: string, body?: unknown, headers: Headers = {}) => {
    const ofChanges = method !== "GET" && { Origin: adminUrl, "X-CSRF-Token": csrfToken };
    const all = { "Content-Type": "application/json", cookie: cookie(), ...ofChanges, ...headers };
    const response = await fetch(`${url}/api/v1${path}`, {
      method,
      headers: Object.entries(all).filter((it): it is [string, string] => it[1] !== undefined),
      ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const setCookies = response.headers.getSetCookie();
    for (const [name = "", value = ""] of setCookies.map((it) => it.split(/[=;]/))) {
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    const answer = (await response.json()) as Answer;
    csrfToken = answer.data?.csrfToken ?? csrfToken;
    const retryAfter = response.headers.get("Retry-After");
    const requestId = response.headers.get("X-Request-Id");
    return {
      status: response.status,
      setCookie: setCookies[0],
      retryAfter,
      requestId,
      body: answer,
    };
  };
  return {
    send,
    logIn: (credentials: object = { email: ana.email, password }, headers: Headers = {}) =>
      send("POST", "/auth/login", credentials, headers),
    getSession: (headers: Headers = {}) => send("GET", "/auth/session", undefined, headers),
    logOut: (headers: Headers = {}) => send("POST", "/auth/logout", undefined, headers),
    changePassword: (body: object, headers: Headers = {}) =>
      send("POST", "/auth/password", body, headers),
    setUpMfa: (currentPassword = password) => send("POST", "/auth/mfa/setup", { currentPassword }),
    confirmMfa: (code: string) => send("POST", "/auth/mfa/confirm", { code }),
    disableMfa: (code: string, currentPassword = password) =>
      send("POST", "/auth/mfa/disable", { currentPassword, code }),
    verifyMfa: (code: string, headers: Headers = {}) =>
      send("POST", "/auth/mfa/verify", { code }, headers),
    copy: () => openBrowser(url, cookie(), csrfToken),
    cookie: (name: string) => jar.get(name),
    token: () => jar.get(cookieName),
    csrfToken: () => csrfToken,
  };
};

type Api = Awaited<ReturnType<typeof startApi>>;

// As if that person had turned it on some time ago. Nobody has its codes.
export const turnOnMfa = (db: Db, userId: string) =>
  db.orm.public.UserMfa.create({
    userId,
    encryptedSecret: "not-used",
    recoveryCodeHashes: [],
    enabledAt: new Date(),
  });

// A browser where that person is already in. If their role needs a second factor, it is turned on
// later, so that signing in does not ask for the code.
export async function signIn({ db, url }: Api, email: string = ana.email, headers: Headers = {}) {
  const user = await db.orm.public.User.where({ email }).first();
  const { id: userId = "", role = "VIEWER" } = user ?? {};
  if (needsMfa[role]) await db.orm.public.UserMfa.where({ userId }).deleteAndCount();
  const browser = openBrowser(url);
  expect((await browser.logIn({ email, password }, headers)).status).toBe(200);
  if (needsMfa[role]) await turnOnMfa(db, userId);
  return browser;
}

// Somebody who turned on their second factor with their application, and what they need to sign in.
export async function createUserWithMfa(
  { db, url, codeOf }: Api,
  { email, ...user }: { email: string; name: string; role: Role } = ana,
) {
  const { id } = await createUser(db, { email, ...user });
  const browser = openBrowser(url);
  await browser.logIn({ email, password });
  const secret = `${(await browser.setUpMfa()).body.data?.secret}`;
  const { body } = await browser.confirmMfa(codeOf(secret));
  await browser.logOut();

  // A browser where that person already wrote the password.
  const open = async () => {
    const browser = openBrowser(url);
    const { body } = await browser.logIn({ email, password });
    expect(body.data).toEqual({ mfaRequired: true });
    return browser;
  };
  const code = (seconds?: number) => codeOf(secret, seconds);
  return { id, open, code, recoveryCodes: body.data?.recoveryCodes ?? [] };
}
