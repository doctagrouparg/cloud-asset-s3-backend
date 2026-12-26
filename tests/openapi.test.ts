import { readFile } from "node:fs/promises";
import { Validator } from "@seriousme/openapi-schema-validator";
import { expect, test, vi } from "vitest";
import type { z } from "zod";
import type { ZodOpenApiOperationObject, ZodOpenApiPathsObject } from "zod-openapi";
import { contractFile, createContract, paths, toText } from "../scripts/openapi.js";
import { routesOf } from "../src/shared/access.js";
import {
  adminUrl,
  ana,
  createApp,
  createRoutes,
  createSettings,
  createUser,
  password,
  startApi,
  turnOnMfa,
} from "./api.js";

vi.setConfig({ testTimeout: 30_000 });

const operations = Object.entries<ZodOpenApiPathsObject[string]>(paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({
    path,
    method: method.toUpperCase(),
    ...(operation as ZodOpenApiOperationObject),
  })),
);

test("openapi.json is the one that the code generates", async () => {
  const file = await readFile(contractFile, "utf8");

  expect(file, "Run pnpm run openapi, and commit openapi.json").toBe(toText(createContract()));
});

test("the contract is valid", async () => {
  expect(await new Validator().validate({ ...createContract() })).toEqual({ valid: true });
});

// Only to see its routes: they are never used.
const createUnusedRoutes = () =>
  createRoutes({ db: {} as never, redis: {} as never, ...createSettings() });

const sort = (routes: { method: string; path: string }[]) =>
  routes.toSorted((one, other) => (one.path + one.method).localeCompare(other.path + other.method));

// If whoever has to turn on their second factor first cannot use it yet.
const needsMfaIn = ({ responses }: ZodOpenApiOperationObject) =>
  `${responses?.["403"]?.description}`.includes("MFA_SETUP_REQUIRED");

// What the contract says, with the words of the routes.
const accessIn = (operation: ZodOpenApiOperationObject) => {
  const { security = [] } = operation;
  if (security.length === 0) return "public";
  const permission = security.flatMap(({ session = [] }) => session).join();
  return permission || (needsMfaIn(operation) ? "session" : "mfa-pending");
};

test("the contract has every route of the API, and no other, with who can use it", () => {
  const app = createApp(createUnusedRoutes());

  const described = operations.map(({ method, path, ...operation }) => ({
    method,
    path: `/api/v1${path}`,
    access: accessIn(operation),
  }));
  const routes = routesOf(app.router)
    // Only Docker uses these two.
    .filter(({ path }) => !["/health", "/ready"].includes(path))
    .map((route) => ({ ...route, path: route.path.replace(/:(\w+)/g, "{$1}").replace(/\/$/, "") }));
  expect(sort(routes), "Describe the route in the schemas of its module").toEqual(sort(described));
});

// Starts the API and signs in. Then it sends requests, and checks that the contract has each answer,
// with nothing else in it.
async function openClient() {
  const { db, url, wait, codeOf } = await startApi();
  const { id } = await createUser(db, { ...ana, role: "SUPER_ADMIN" });

  const send = async (method: string, path: string, { id, body, headers }: Request = {}) => {
    const address = `${url}/api/v1${path.replaceAll(/{\w+}/g, id ?? crypto.randomUUID())}`;
    const response = await fetch(address, {
      method,
      headers: { "Content-Type": "application/json", Origin: adminUrl, ...headers },
      ...(body && { body: JSON.stringify(body) }),
    });
    const operation = operations.find((it) => it.method === method && it.path === path);
    const answers = operation?.responses as Record<number, Answer>;
    const schema = answers[response.status]?.content["application/json"].schema;
    const answer = (await response.json()) as {
      data?: Partial<Record<string, string>>;
      error?: { code: string };
    };
    expect(schema?.parse(answer), `${method} ${path} ${response.status}`).toEqual(answer);

    const [setCookie = ""] = response.headers.getSetCookie();
    const cookie = setCookie.split(";")[0] ?? "";
    return { status: response.status, cookie, data: answer.data, code: answer.error?.code };
  };
  const logIn = (body: object) => send("POST", "/auth/login", { body });

  const { cookie, data } = await logIn({ email: ana.email, password });
  const csrf = { "X-CSRF-Token": `${data?.csrfToken}` };
  return { send, logIn, wait, codeOf, cookie, csrf, turnOnMfa: () => turnOnMfa(db, id) };
}

interface Request {
  // Without it, one that does not exist.
  id?: string | undefined;
  body?: object;
  headers?: Record<string, string>;
}
interface Answer {
  content: { "application/json": { schema: z.ZodType } };
}

test("the API answers what the contract says", async () => {
  const { send, logIn, wait, codeOf, cookie, csrf } = await openClient();
  const headers = { cookie, ...csrf };

  expect((await send("GET", "/auth/session", { headers: { cookie } })).status).toBe(200);
  const list = () => send("GET", "/audit-logs", { headers: { cookie } });
  expect(await list()).toMatchObject({ status: 403, code: "MFA_SETUP_REQUIRED" });
  const setUp = { headers, body: { currentPassword: password } };
  const { status, data } = await send("POST", "/auth/mfa/setup", setUp);
  expect(status).toBe(200);
  const code = codeOf(`${data?.secret}`);
  const confirm = () => send("POST", "/auth/mfa/confirm", { headers, body: { code } });
  expect([(await confirm()).status, (await confirm()).status]).toEqual([200, 409]);
  expect((await list()).status).toBe(200);

  const project = { name: "Tienda Norte", slug: "tienda-norte" };
  const create = () => send("POST", "/projects", { headers, body: project });
  const { status: created, data: { id, updatedAt } = {} } = await create();
  expect([created, (await create()).code]).toEqual([201, "CONFLICT"]);
  const body = { updatedAt, name: "Norte" };
  const change = () => send("PATCH", "/projects/{id}", { id, headers, body });
  expect([(await change()).status, (await change()).code]).toEqual([200, "EDIT_CONFLICT"]);
  expect((await send("GET", "/projects", { headers })).status).toBe(200);
  expect((await send("GET", "/projects/{id}", { id, headers })).status).toBe(200);
  expect((await send("GET", "/projects/{id}", { headers })).status).toBe(404);

  expect((await send("POST", "/auth/logout", { headers })).status).toBe(200);

  const started = await logIn({ email: ana.email, password });
  expect(started).toMatchObject({ status: 200, data: { mfaRequired: true } });
  const verify = (code: string) =>
    send("POST", "/auth/mfa/verify", { headers: { cookie: started.cookie }, body: { code } });
  expect((await verify(code)).status).toBe(401);
  wait({ minutes: 1 });
  expect((await verify(codeOf(`${data?.secret}`))).status).toBe(200);

  const wrong = { email: "nadie@ejemplo.test", password };
  for (let attempt = 0; attempt < 5; attempt++) expect((await logIn(wrong)).status).toBe(401);
  expect((await logIn(wrong)).status).toBe(429);
});

test("without signing in, only the routes that the contract says can be used", async () => {
  const { send } = await openClient();

  for (const { method, path, security } of operations) {
    const { status } = await send(method, path);
    expect(status === 401, `${method} ${path} ${status}`).toBe(security?.length !== 0);
  }
});

test("without the CSRF token, only the routes that the contract says can be used", async () => {
  const { send, cookie, turnOnMfa } = await openClient();
  await turnOnMfa();

  for (const { method, path, security } of operations) {
    const { status } = await send(method, path, { headers: { cookie } });
    const needsIt = security?.some((needed) => "csrf" in needed) ?? false;
    expect(status === 403, `${method} ${path} ${status}`).toBe(needsIt);
  }
});

test("without the second factor that the role needs, only the routes that the contract says can be used", async () => {
  const { send, logIn } = await openClient();

  for (const { method, path, ...operation } of operations) {
    // One of them signs out.
    const { cookie, data } = await logIn({ email: ana.email, password });
    const headers = { cookie, "X-CSRF-Token": `${data?.csrfToken}` };
    const { code } = await send(method, path, { headers });
    const isRejected = code === "MFA_SETUP_REQUIRED";
    expect(isRejected, `${method} ${path} ${code}`).toBe(needsMfaIn(operation));
  }
});
