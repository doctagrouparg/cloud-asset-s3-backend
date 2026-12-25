import { readFile } from "node:fs/promises";
import { Validator } from "@seriousme/openapi-schema-validator";
import { type Express, Router } from "express";
import { expect, test, vi } from "vitest";
import type { z } from "zod";
import type { ZodOpenApiOperationObject, ZodOpenApiPathsObject } from "zod-openapi";
import { contractFile, createContract, paths, toText } from "../scripts/openapi.js";
import {
  adminUrl,
  ana,
  createApp,
  createRoutes,
  createSettings,
  createUser,
  password,
  startApi,
} from "./api.js";

vi.setConfig({ testTimeout: 30_000 });

const operations = Object.entries<ZodOpenApiPathsObject[string]>(paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({
    path,
    method: method.toUpperCase(),
    ...(operation as ZodOpenApiOperationObject),
  })),
);

const isRouter = (it: unknown): it is Router => typeof it === "function" && "stack" in it;

// Every route of the API. Express forgets the address of a router inside another, so this writes
// them down while it is built.
function routesOf(create: () => Express) {
  const use = vi.spyOn(Router.prototype, "use");
  const app = create();
  const mounts = use.mock.calls.map((args, index) => {
    const [path, ...handlers] = typeof args[0] === "string" ? args : ["", ...args];
    return { parent: use.mock.contexts[index], path, routers: handlers.flat().filter(isRouter) };
  });
  use.mockRestore();

  const list = (router: Router, address: string): string[] => [
    ...router.stack.flatMap(({ route }) =>
      route
        ? route.stack.map(({ method }) => `${method?.toUpperCase()} ${address}${route.path}`)
        : [],
    ),
    ...mounts
      .filter(({ parent }) => parent === router)
      .flatMap(({ path, routers }) => routers.flatMap((it) => list(it, address + path))),
  ];
  const routes = list(app.router, "").map((route) =>
    route.replace(/:(\w+)/g, "{$1}").replace(/\/$/, ""),
  );
  return [...new Set(routes)].sort();
}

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

test("the contract has every route of the API, and no other", () => {
  const routes = routesOf(() => createApp(createUnusedRoutes()));

  const described = operations.map(({ method, path }) => `${method} /api/v1${path}`);
  // Only Docker uses these two.
  const expected = ["GET /health", "GET /ready", ...described].sort();
  expect(routes, "Describe the route in the schemas of its module").toEqual(expected);
});

test("finds a route wherever it is", () => {
  const routes = routesOf(() => {
    const inside = Router().get("/", vi.fn()).patch("/:id/parts/:part", vi.fn(), vi.fn());
    const middle = Router().use(vi.fn(), Router().use("/inside", inside));
    return createApp(createUnusedRoutes().use("/middle", middle));
  });

  expect(routes).toContain("GET /api/v1/middle/inside");
  expect(routes).toContain("PATCH /api/v1/middle/inside/{id}/parts/{part}");
});

// Starts the API and signs in. Then it sends requests, and checks that the contract has each answer,
// with nothing else in it.
async function openClient() {
  const { db, url } = await startApi();
  await createUser(db);

  const send = async (method: string, path: string, { body, headers }: Request = {}) => {
    const address = `${url}/api/v1${path.replaceAll(/{\w+}/g, crypto.randomUUID())}`;
    const response = await fetch(address, {
      method,
      headers: { "Content-Type": "application/json", Origin: adminUrl, ...headers },
      ...(body && { body: JSON.stringify(body) }),
    });
    const operation = operations.find((it) => it.method === method && it.path === path);
    const answers = operation?.responses as Record<number, Answer>;
    const schema = answers[response.status]?.content["application/json"].schema;
    const answer = (await response.json()) as { data?: { csrfToken: string } };
    expect(schema?.parse(answer), `${method} ${path} ${response.status}`).toEqual(answer);

    const [setCookie = ""] = response.headers.getSetCookie();
    return { status: response.status, cookie: setCookie.split(";")[0] ?? "", data: answer.data };
  };
  const logIn = (body: object) => send("POST", "/auth/login", { body });

  const { cookie, data } = await logIn({ email: ana.email, password });
  return { send, logIn, cookie, csrf: { "X-CSRF-Token": `${data?.csrfToken}` } };
}

interface Request {
  body?: object;
  headers?: Record<string, string>;
}
interface Answer {
  content: { "application/json": { schema: z.ZodType } };
}

test("the API answers what the contract says", async () => {
  const { send, logIn, cookie, csrf } = await openClient();

  expect((await send("GET", "/auth/session", { headers: { cookie } })).status).toBe(200);
  expect((await send("POST", "/auth/logout", { headers: { cookie, ...csrf } })).status).toBe(200);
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
  const { send, cookie } = await openClient();

  for (const { method, path, security } of operations) {
    const { status } = await send(method, path, { headers: { cookie } });
    const needsIt = security?.some((needed) => "csrf" in needed) ?? false;
    expect(status === 403, `${method} ${path} ${status}`).toBe(needsIt);
  }
});
