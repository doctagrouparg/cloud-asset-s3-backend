import { Router } from "express";
import { expect, test, vi } from "vitest";
import { type Role, roles } from "../src/modules/users/roles.js";
import { allowAnybody, routesOf } from "../src/shared/access.js";
import { type Permission, permissionSchema } from "../src/shared/permissions.js";
import { sendData } from "../src/shared/responses.js";
import { createApp, createUser, openBrowser, password, startApi } from "./api.js";
import { localEnv, start } from "./program.js";

vi.setConfig({ testTimeout: 30_000 });

const permissions = permissionSchema.options;

// The table of the documentation, row by row. A permission that is in no row fails the test.
const matrix: [action: string, needed: Permission[], who: Role[]][] = [
  [
    "see projects, the library, jobs and statistics",
    [
      "projects:read",
      "assets:read",
      "folders:read",
      "profiles:read",
      "jobs:read",
      "domains:read",
      "usage:read",
    ],
    ["SUPER_ADMIN", "ADMIN", "VIEWER"],
  ],
  [
    "upload, move, publish, hide, and send to the trash",
    [
      "uploads:write",
      "assets:write",
      "assets:publish",
      "folders:write",
      "media:sign",
      "jobs:write",
    ],
    ["SUPER_ADMIN", "ADMIN"],
  ],
  ["purge", ["assets:purge"], ["SUPER_ADMIN", "ADMIN"]],
  [
    "configure projects, domains, profiles and webhooks",
    ["projects:write", "domains:write", "profiles:write", "webhooks:read", "webhooks:write"],
    ["SUPER_ADMIN", "ADMIN"],
  ],
  ["the API keys of a project", ["api-keys:read", "api-keys:write"], ["SUPER_ADMIN", "ADMIN"]],
  ["see the audit log", ["audit:read"], ["SUPER_ADMIN", "ADMIN"]],
  ["the API keys of the platform", ["platform-keys:write"], ["SUPER_ADMIN"]],
  ["users, roles, and the sessions of others", ["users:read", "users:write"], ["SUPER_ADMIN"]],
  ["the settings of the platform", ["settings:read", "settings:write"], ["SUPER_ADMIN"]],
];

// In an address of Express, what comes after ":" is a parameter.
const addressOf = (permission: Permission) => `/test/${permission.replace(":", "/")}`;

// The API with a route for each permission, to read and to change something. It counts how many
// changes were made.
async function startWithRoutes() {
  const changed = vi.fn();
  const api = await startApi({
    addRoutes: (routes, allow) => {
      for (const permission of permissions) {
        routes.get(addressOf(permission), allow(permission), (_request, response) => {
          sendData(response, null);
        });
        routes.post(addressOf(permission), allow(permission), (_request, response) => {
          changed(response.locals.actor.name);
          sendData(response, null);
        });
      }
    },
  });
  // Signs in as somebody new, with that role.
  const signIn = async (role: Role) => {
    const email = `${role.toLowerCase()}@ejemplo.test`;
    const { id } = await createUser(api.db, { email, name: role, role });
    const browser = openBrowser(api.url);
    const { status, body } = await browser.logIn({ email, password });
    expect(status).toBe(200);
    return {
      ...browser,
      ...actionsIn(browser),
      id,
      email,
      permissions: body.data?.permissions,
    };
  };
  return { ...api, signIn, changed };
}

const actionsIn = ({ send }: ReturnType<typeof openBrowser>) => ({
  read: (permission: Permission) => send("GET", addressOf(permission)),
  change: (permission: Permission, headers = {}) =>
    send("POST", addressOf(permission), undefined, headers),
});

const forbidden = (permission: Permission) => ({
  status: 403,
  body: {
    error: {
      code: "FORBIDDEN",
      message: `Falta el permiso ${permission}`,
      requestId: expect.any(String),
    },
  },
});

test("each role can do what its column of the table says, and nothing else", async () => {
  const { signIn } = await startWithRoutes();
  expect(matrix.flatMap(([, needed]) => needed).sort()).toEqual([...permissions].sort());

  for (const role of roles) {
    const { read, getSession, permissions: allowed } = await signIn(role);

    const expected = matrix.flatMap(([, needed, who]) => (who.includes(role) ? needed : []));
    for (const [action, needed, who] of matrix) {
      for (const permission of needed) {
        const answer = await read(permission);
        const why = `${role}: ${action} (${permission})`;
        if (who.includes(role)) expect(answer.status, why).toBe(200);
        else expect(answer, why).toMatchObject(forbidden(permission));
      }
    }
    // The dashboard decides what to show with this, so it is the same.
    expect(allowed?.toSorted()).toEqual(expected.sort());
    expect((await getSession()).body.data?.permissions).toEqual(allowed);
  }
});

test("a VIEWER that calls a route directly changes nothing, and an ADMIN does", async () => {
  const { signIn, changed } = await startWithRoutes();
  const viewer = await signIn("VIEWER");
  const admin = await signIn("ADMIN");

  expect(await viewer.change("projects:write")).toMatchObject(forbidden("projects:write"));
  expect(changed).not.toHaveBeenCalled();

  expect(await admin.change("projects:write")).toMatchObject({ status: 200 });
  expect(changed).toHaveBeenCalledExactlyOnceWith(admin.email);
});

test("another role counts from the next request, with the session that was open", async () => {
  const { db, signIn } = await startWithRoutes();
  const { id, change, getSession } = await signIn("ADMIN");
  const setRole = (role: Role) => db.orm.public.User.where({ id }).updateAndCount({ role });
  expect(await change("projects:write")).toMatchObject({ status: 200 });

  await setRole("VIEWER");
  expect(await change("projects:write")).toMatchObject(forbidden("projects:write"));
  expect((await getSession()).body.data).toMatchObject({ user: { role: "VIEWER" } });

  await setRole("SUPER_ADMIN");
  expect(await change("users:write")).toMatchObject({ status: 200 });
});

test("without a session, or without the CSRF token, the permission is not even looked at", async () => {
  const { url, signIn, changed } = await startWithRoutes();
  const admin = await signIn("ADMIN");

  for (const permission of ["projects:write", "users:write"] as const) {
    expect(await actionsIn(openBrowser(url)).change(permission)).toMatchObject({
      status: 401,
      body: { error: { code: "UNAUTHORIZED" } },
    });
    expect(await admin.change(permission, { "X-CSRF-Token": undefined })).toMatchObject({
      status: 403,
      body: { error: { message: "Hay que cargar la página de nuevo" } },
    });
  }
  expect(changed).not.toHaveBeenCalled();
});

test("the API does not start if a route does not say who can use it, and says which one", async () => {
  const api = start(["tests/fixtures/forgotten-route.ts", "api"], localEnv());

  await api.endsWith(1);

  const [line, ...others] = api.lines();
  expect(line).toMatchObject({
    level: "fatal",
    msg: "Say who can use these routes, with allow() before anything else: GET /api/v1/folders/:id",
  });
  expect(others).toEqual([]);
});

test("finds every route that does not say it, wherever it is", () => {
  const handler = vi.fn();
  const inside = Router()
    .get("/", handler)
    // Too late: the first one could already answer.
    .patch("/:id", handler, allowAnybody)
    .delete("/:id", allowAnybody, handler);
  inside.route("/both").get(allowAnybody, handler).post(handler);
  inside.route("/all").all(allowAnybody).get(handler);
  const routes = Router()
    .use("/middle", handler, Router().use("/inside", inside))
    .use(Router().put(["/one", "/two"], handler));

  expect(() => createApp(routes)).toThrow(
    /: GET \/api\/v1\/middle\/inside\/, PATCH \/api\/v1\/middle\/inside\/:id, POST \/api\/v1\/middle\/inside\/both, PUT \/api\/v1\/one, PUT \/api\/v1\/two$/,
  );
});

test("a route that asks for no permission says so", () => {
  const routes = Router().get("/anybody", allowAnybody, vi.fn());

  expect(routesOf(createApp(routes).router)).toEqual([
    { method: "GET", path: "/health", access: "public" },
    { method: "GET", path: "/ready", access: "public" },
    { method: "GET", path: "/api/v1/anybody", access: "public" },
  ]);
});
