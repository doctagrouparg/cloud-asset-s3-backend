import { once } from "node:events";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { Validator } from "@seriousme/openapi-schema-validator";
import { type Express, Router } from "express";
import { expect, onTestFinished, test, vi } from "vitest";
import type { z } from "zod";
import type { ZodOpenApiOperationObject, ZodOpenApiPathsObject } from "zod-openapi";
import { contractFile, createContract, paths, toText } from "../scripts/openapi.js";
import { createUsersModule } from "../src/modules/users/index.js";
import { logger } from "../src/shared/logger.js";
import { createMigratedDatabase } from "./database.js";
import { localEnv } from "./program.js";

for (const [name, value] of Object.entries(localEnv())) vi.stubEnv(name, value);
const { createApp, createRoutes } = await import("../src/app.js");

vi.setConfig({ testTimeout: 30_000 });
// Without its lines, the ones of the tests can be read.
logger.level = "silent";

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

test("the contract has every route of the API, and no other", () => {
  const routes = routesOf(() => createApp(createRoutes({ db: {} as never })));

  const described = operations.map(({ method, path }) => `${method} /api/v1${path}`);
  // Only Docker uses these two.
  const expected = ["GET /health", "GET /ready", ...described].sort();
  expect(routes, "Describe the route in the schemas of its module").toEqual(expected);
});

test("finds a route wherever it is", () => {
  const routes = routesOf(() => {
    const inside = Router().get("/", vi.fn()).patch("/:id/parts/:part", vi.fn(), vi.fn());
    const middle = Router().use(vi.fn(), Router().use("/inside", inside));
    return createApp(createRoutes({ db: {} as never }).use("/middle", middle));
  });

  expect(routes).toContain("GET /api/v1/middle/inside");
  expect(routes).toContain("PATCH /api/v1/middle/inside/{id}/parts/{part}");
});

async function startApi() {
  const { db } = await createMigratedDatabase();
  const server = createApp(createRoutes({ db })).listen(0);
  onTestFinished(() => {
    server.close();
  });
  await once(server, "listening");
  const url = `http://localhost:${(server.address() as AddressInfo).port}/api/v1`;

  // Sends a request, and checks that the contract has that answer, with nothing else in it.
  const send = async (method: string, path: string, { body, cookie = "" }: Request = {}) => {
    const response = await fetch(url + path.replaceAll(/{\w+}/g, crypto.randomUUID()), {
      method,
      headers: { "Content-Type": "application/json", cookie },
      ...(body && { body: JSON.stringify(body) }),
    });
    const operation = operations.find((it) => it.method === method && it.path === path);
    const answers = operation?.responses as Record<number, Answer>;
    const schema = answers[response.status]?.content["application/json"].schema;
    const answer = await response.json();
    expect(schema?.parse(answer), `${method} ${path} ${response.status}`).toEqual(answer);

    const [setCookie = ""] = response.headers.getSetCookie();
    return { status: response.status, cookie: setCookie.split(";")[0] };
  };
  return { db, send };
}

interface Request {
  body?: object;
  cookie?: string | undefined;
}
interface Answer {
  content: { "application/json": { schema: z.ZodType } };
}

test("the API answers what the contract says", async () => {
  const { db, send } = await startApi();
  const user = { email: "ana@ejemplo.test", password: "una-buena-clave" };
  await createUsersModule({ db }).service.createFirstSuperAdmin({ ...user, name: "Ana" });

  const wrong = await send("POST", "/auth/login", { body: { ...user, password: "otra" } });
  expect(wrong.status).toBe(401);
  const { status, cookie } = await send("POST", "/auth/login", { body: user });
  expect(status).toBe(200);
  expect((await send("GET", "/auth/session", { cookie })).status).toBe(200);
  expect((await send("POST", "/auth/logout", { cookie })).status).toBe(200);
});

test("without signing in, only the routes that the contract says can be used", async () => {
  const { send } = await startApi();

  for (const { method, path, security } of operations) {
    const { status } = await send(method, path);
    expect(status === 401, `${method} ${path} ${status}`).toBe(security?.length !== 0);
  }
});
