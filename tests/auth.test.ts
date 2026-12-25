import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, test, vi } from "vitest";
import type { Db } from "../src/lib/create-client.js";
import { hashPassword } from "../src/modules/users/passwords.js";
import { logger } from "../src/shared/logger.js";
import { createMigratedDatabase, runSql } from "./database.js";
import { localEnv, start, takePort } from "./program.js";

for (const [name, value] of Object.entries(localEnv())) vi.stubEnv(name, value);
const { createApp, createRoutes } = await import("../src/app.js");

vi.setConfig({ testTimeout: 30_000 });
// Without its lines, the ones of the tests can be read.
logger.level = "silent";

const cookieName = "__Host-cloud_asset_s3_session";
const password = "una-buena-clave";
const passwordHash = await hashPassword(password);
const ana = { email: "ana@ejemplo.test", name: "Ana", role: "SUPER_ADMIN" } as const;
const eva = { ...ana, email: "eva@ejemplo.test", name: "Eva" };

const createUser = (db: Db, user: typeof ana | typeof eva = ana) =>
  db.orm.public.User.create({ ...user, passwordHash });

const disable = (db: Db, { id }: { id: string }) =>
  db.orm.public.User.where({ id }).updateAndCount({ enabled: false });

const lastLoginOf = async (db: Db, id: string) =>
  (await db.orm.public.User.where({ id }).first())?.lastLoginAt;

// Sends requests as a browser would: it keeps the cookie, and sends it back.
const openBrowser = (url: string, cookie?: string) => {
  const send = async (method: string, path: string, body?: unknown, headers = {}) => {
    const response = await fetch(`${url}/api/v1/auth${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const [setCookie] = response.headers.getSetCookie();
    if (setCookie) cookie = setCookie.split(";")[0];
    return { status: response.status, setCookie, body: await response.json() };
  };
  return {
    logIn: (credentials: object = { email: ana.email, password }, headers = {}) =>
      send("POST", "/login", credentials, headers),
    getSession: () => send("GET", "/session"),
    logOut: () => send("POST", "/logout"),
    copy: () => openBrowser(url, cookie),
    token: () => cookie?.replace(`${cookieName}=`, ""),
  };
};

// The real API, with its own database and a clock that only moves when the test says so.
async function startApi() {
  const { db } = await createMigratedDatabase();
  let time = Date.parse("2026-12-25T12:00:00Z");
  const server = createApp(createRoutes({ db, now: () => new Date(time) })).listen(0);
  onTestFinished(() => {
    server.close();
  });
  await once(server, "listening");

  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  const wait = ({ hours = 0, minutes = 0 }) => {
    time += (hours * 60 + minutes) * 60_000;
  };
  return { db, url, wait, now: () => new Date(time) };
}

test("signs in, says who it is, and after signing out the same cookie does not work", async () => {
  const { db, url, now } = await startApi();
  const { id } = await createUser(db);
  const browser = openBrowser(url);
  expect(await browser.getSession()).toMatchObject({ status: 401 });

  const { status, body, setCookie } = await browser.logIn({ email: "Ana@Ejemplo.test", password });

  const answer = { data: { user: { id, ...ana } }, meta: {} };
  expect({ status, body }).toEqual({ status: 200, body: answer });
  expect(setCookie?.split("; ").slice(1)).toEqual([
    `Max-Age=${7 * 24 * 60 * 60}`,
    "Path=/",
    expect.stringMatching(/^Expires=/),
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ]);
  expect(await lastLoginOf(db, id)).toEqual(now());
  expect(await browser.getSession()).toMatchObject({ status: 200, body: answer });

  const thief = browser.copy();
  const closed = await browser.logOut();

  expect(closed).toMatchObject({ status: 200, body: { data: null } });
  // The browser deletes it because of the date, but only if the rest is the same.
  expect(closed.setCookie?.split("; ")).toEqual([
    `${cookieName}=`,
    "Path=/",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ]);
  const message = "Falta ingresar, o la sesión ya terminó";
  const rejected = { status: 401, body: { error: { code: "UNAUTHORIZED", message } } };
  expect(await thief.getSession()).toMatchObject(rejected);
  expect(await thief.logOut()).toMatchObject(rejected);
});

test("does not say if what is wrong is the email or the password, nor by how long it takes", async () => {
  const { db, url } = await startApi();
  await createUser(db);
  await disable(db, await createUser(db, eva));
  const wrong = {
    // It does not say either that no password is that short.
    password: { email: ana.email, password: "corta" },
    email: { email: "nadie@ejemplo.test", password },
    disabled: { email: eva.email, password },
  };
  const times: Record<string, number[]> = { password: [], email: [], disabled: [] };

  for (let round = 0; round < 5; round++) {
    for (const [name, credentials] of Object.entries(wrong)) {
      const begin = performance.now();
      const answer = await openBrowser(url).logIn(credentials);
      times[name]?.push(performance.now() - begin);

      const error = {
        code: "UNAUTHORIZED",
        message: "El correo o la contraseña no son correctos",
        requestId: expect.any(String),
      };
      expect(answer).toEqual({ status: 401, body: { error } });
    }
  }
  const [shortest = 0, , longest = 0] = Object.values(times)
    .map((values) => values.sort((a, b) => a - b)[2] ?? 0)
    .sort((a, b) => a - b);
  expect(shortest / longest, JSON.stringify(times)).toBeGreaterThan(0.5);
  expect(await db.orm.public.Session.all()).toEqual([]);
});

test("asks for both", async () => {
  const { url } = await startApi();

  expect(await openBrowser(url).logIn({ email: "ana" })).toMatchObject({
    status: 400,
    body: { error: { details: [{ field: "email" }, { field: "password" }] } },
  });
});

test("a session ends after 8 hours without being used", async () => {
  const { db, url, wait } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();

  wait({ hours: 7, minutes: 59 });
  expect(await browser.getSession()).toMatchObject({ status: 200 });
  wait({ hours: 7, minutes: 59 });
  expect(await browser.getSession()).toMatchObject({ status: 200 });
  wait({ hours: 8 });
  expect(await browser.getSession()).toMatchObject({ status: 401 });
});

test("a session ends after 7 days, even if it is used every 7 hours", async () => {
  const { db, url, wait } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();

  for (let hours = 7; hours < 7 * 24; hours += 7) {
    wait({ hours: 7 });
    expect(await browser.getSession(), `${hours} hours`).toMatchObject({ status: 200 });
  }
  wait({ hours: 7 });
  expect(await browser.getSession()).toMatchObject({ status: 401 });

  await openBrowser(url).logIn();
  expect(await db.orm.public.Session.all()).toHaveLength(1);
});

test("a user who is disabled is out from the next request", async () => {
  const { db, url } = await startApi();
  const user = await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();

  await disable(db, user);

  expect(await browser.getSession()).toMatchObject({ status: 401 });
});

test("each time it is another session, and the one that the browser had is closed", async () => {
  const { db, url } = await startApi();
  await createUser(db);
  const browser = openBrowser(url, `theme=dark; ${cookieName}=invented`);

  await browser.logIn();
  const first = browser.copy();
  expect(first.token()).toMatch(/^[\w-]{43}$/);
  expect(await first.getSession()).toMatchObject({ status: 200 });

  await browser.logIn();
  expect(browser.token()).not.toBe(first.token());
  expect(await browser.getSession()).toMatchObject({ status: 200 });
  expect(await first.getSession()).toMatchObject({ status: 401 });
});

test("finds the cookie among others, and only by its whole name", async () => {
  const { db, url } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();

  const among = openBrowser(url, `theme=dark; ${cookieName}=${browser.token()}`);
  // Another address of the same domain can leave this one, but not one that starts with __Host-.
  const other = openBrowser(url, `theme=dark; other${cookieName}=${browser.token()}`);

  expect(await among.getSession()).toMatchObject({ status: 200 });
  expect(await other.getSession()).toMatchObject({ status: 401 });
});

test("signing in deletes the sessions of that person that already ended, and no other", async () => {
  const { db, url, wait } = await startApi();
  const users = [await createUser(db), await createUser(db, eva)];
  await openBrowser(url).logIn();
  await openBrowser(url).logIn({ email: eva.email, password });
  wait({ hours: 5 });
  const open = openBrowser(url);
  await open.logIn();
  wait({ hours: 3 });

  await openBrowser(url).logIn();

  const sessions = await db.orm.public.Session.all();
  expect(users.map(({ id }) => sessions.filter(({ userId }) => userId === id).length)).toEqual([
    2, 1,
  ]);
  expect(await open.getSession()).toMatchObject({ status: 200 });
});

test("the database has where the person signed in from, and only the hash of the token", async () => {
  const { db, url, now } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);

  // Nginx replaces what the client wrote there. If it only added its part, this would not change.
  await browser.logIn(undefined, {
    "User-Agent": "A browser",
    "X-Forwarded-For": "198.51.100.1, 203.0.113.7",
  });

  const sessions = await db.orm.public.Session.all();
  expect(sessions).toMatchObject([
    { ip: "203.0.113.7", userAgent: "A browser", createdAt: now(), lastUsedAt: now() },
  ]);
  expect(JSON.stringify(sessions)).not.toContain(browser.token());
});

test("the last use is written once a minute, and not in each request", async () => {
  const { db, url, wait, now } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();
  const lastUse = async () => (await db.orm.public.Session.first())?.lastUsedAt;
  const begin = now();

  wait({ minutes: 1 });
  await browser.getSession();
  expect(await lastUse()).toEqual(begin);

  wait({ minutes: 1 });
  await browser.getSession();
  expect(await lastUse()).toEqual(now());
});

test("the cookie of one environment does not work in another", async () => {
  const [develop, staging] = await Promise.all([startApi(), startApi()]);
  await createUser(develop.db);
  await createUser(staging.db);
  const browser = openBrowser(develop.url);
  await browser.logIn();

  const other = openBrowser(staging.url, `${cookieName}=${browser.token()}`);

  expect(await browser.getSession()).toMatchObject({ status: 200 });
  expect(await other.getSession()).toMatchObject({ status: 401 });
});

test("if the session cannot be saved nothing changes, and the log does not say who it was", async () => {
  const { appUrl, ownerUrl, db } = await createMigratedDatabase();
  const { id } = await createUser(db);
  await runSql(ownerUrl, `ALTER TABLE "Session" ADD CHECK ("userAgent" <> 'Broken')`);
  const { port, release } = await takePort();
  await release();
  const env = { ...localEnv(), DATABASE_URL: appUrl, PORT: port };
  const api = start(["src/main.ts", "api"], env);
  await api.logs(({ msg }) => msg === `API listening on port ${port}`);
  const browser = openBrowser(`http://localhost:${port}`);

  const { status, setCookie } = await browser.logIn(undefined, { "User-Agent": "Broken" });

  expect(status).toBe(500);
  expect(setCookie).toBeUndefined();
  expect(await lastLoginOf(db, id)).toBeNull();

  await browser.logIn();
  await api.logs(({ status }) => status === 200);
  for (const secret of [ana.email, password, passwordHash, `${browser.token()}`]) {
    expect(api.output).not.toContain(secret);
  }
});
