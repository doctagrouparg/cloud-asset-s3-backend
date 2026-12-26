import { once } from "node:events";
import { get, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Router } from "express";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { allowAnybody } from "../src/shared/access.js";
import { NotFoundError } from "../src/shared/errors/app-error.js";
import { logger } from "../src/shared/logger.js";
import { sendData } from "../src/shared/responses.js";
import { localEnv } from "./program.js";

for (const [name, value] of Object.entries(localEnv())) vi.stubEnv(name, value);
const { createApp } = await import("../src/app.js");

const query = "SELECT * FROM users WHERE id = 1";
const userSchema = z.object({
  email: z.email(),
  tags: z.array(z.object({ slug: z.string().min(2) })),
});

const routes = Router();
routes.get("/users", allowAnybody, (_request, response) => {
  sendData(response, [{ id: "1" }], { total: 1 });
});
routes.post("/users", allowAnybody, (request, response) => {
  sendData(response.status(201), userSchema.parse(request.body));
});
routes.get("/users/:id", allowAnybody, async () => {
  throw new NotFoundError("El usuario no existe");
});
routes.get("/failure", allowAnybody, async (_request, response) => {
  response.type("csv");
  throw new Error(`Cannot run ${query}`);
});
routes.get("/failure-halfway", allowAnybody, async (_request, response) => {
  response.write("The first part");
  throw new Error(`Cannot run ${query}`);
});

// Without its lines, the ones of the tests can be read.
logger.level = "silent";
const logged = vi.spyOn(logger, "error");
let server: Server;

beforeAll(async () => {
  server = createApp(routes).listen(0);
  await once(server, "listening");
});
beforeEach(() => {
  logged.mockClear();
});
afterAll(() => {
  server.close();
});

const port = () => (server.address() as AddressInfo).port;

const send = (path: string, init?: RequestInit) => fetch(`http://localhost:${port()}${path}`, init);

const post = (body: string, type = "application/json") =>
  send("/api/v1/users", { method: "POST", headers: { "Content-Type": type }, body });

// Checks the whole body, so that nothing else can be in it.
async function expectError(response: Response, status: number, error: Record<string, unknown>) {
  const requestId = response.headers.get("X-Request-Id");

  expect(requestId).toMatch(/^[\da-f-]{36}$/);
  expect(response.headers.get("Content-Type")).toContain("application/json");
  expect(await response.json()).toEqual({ error: { ...error, requestId } });
  expect(response.status).toBe(status);
}

const invalid = (...details: unknown[]) => ({
  code: "VALIDATION_ERROR",
  message: "Datos inválidos",
  details,
});

test("a correct answer has data and meta, and nothing else", async () => {
  const list = await send("/api/v1/users");
  expect(list.status).toBe(200);
  expect(await list.json()).toEqual({ data: [{ id: "1" }], meta: { total: 1 } });

  const user = { email: "ana@example.com", tags: [] };
  const created = await post(JSON.stringify(user));
  expect(created.status).toBe(201);
  expect(await created.json()).toEqual({ data: user, meta: {} });
});

test("each answer has its own ID, whatever the client sends", async () => {
  const init = { headers: { "X-Request-Id": "chosen-by-the-client" } };
  const answers = [await send("/api/v1/users", init), await send("/api/v1/users", init)];

  const [first, second] = answers.map(({ headers }) => headers.get("X-Request-Id"));
  expect(first).toMatch(/^[\da-f-]{36}$/);
  expect(second).toMatch(/^[\da-f-]{36}$/);
  expect(first).not.toBe(second);
});

test("names every field that is not valid, and says why", async () => {
  const response = await post(JSON.stringify({ email: "ana", tags: [{ slug: "ok" }, {}] }));

  await expectError(
    response,
    400,
    invalid(
      { field: "email", message: expect.stringContaining("correo") },
      { field: "tags.1.slug", message: expect.stringContaining("se esperaba texto") },
    ),
  );
});

test("says so when there is no body", async () => {
  const response = await post('{"email":"ana@example.com","tags":[]}', "text/plain");

  await expectError(
    response,
    400,
    invalid({ field: "body", message: expect.stringContaining("se esperaba objeto") }),
  );
});

test.each([
  ["is not closed", '{"email":'],
  ["is too big", JSON.stringify({ email: "a".repeat(101 * 1024) })],
])("a JSON that %s is not a failure of the API", async (_, body) => {
  const message = "Tiene que ser un JSON válido, de 100 KB como máximo";

  await expectError(await post(body), 400, invalid({ field: "body", message }));
  expect(logged).not.toHaveBeenCalled();
});

test("neither is a URL that is badly encoded", async () => {
  const response = await send("/api/v1/users/%E0");

  await expectError(response, 400, invalid({ field: "url", message: "Está mal codificada" }));
  expect(logged).not.toHaveBeenCalled();
});

test("a route answers with the error that it throws", async () => {
  await expectError(await send("/api/v1/users/2"), 404, {
    code: "NOT_FOUND",
    message: "El usuario no existe",
  });
});

test.each(["/", "/api/v1", "/api/v1/nothing", "/users"])("%s is not a route", async (path) => {
  await expectError(await send(path), 404, { code: "NOT_FOUND", message: "Ruta no encontrada" });
});

test("a failure does not say what happened. The log does", async () => {
  const response = await send("/api/v1/failure");
  const requestId = response.headers.get("X-Request-Id");

  await expectError(response, 500, {
    code: "INTERNAL_ERROR",
    message: "Error interno del servidor",
  });
  expect(logged).toHaveBeenCalledExactlyOnceWith(
    { requestId, err: new Error(`Cannot run ${query}`) },
    "Request failed",
  );
});

test("an answer that fails halfway is cut, and the API goes on", async () => {
  const response = await send("/api/v1/failure-halfway");

  await expect(response.text()).rejects.toThrow();
  expect(logged).toHaveBeenCalledOnce();
  expect((await send("/api/v1/users")).status).toBe(200);
});

test.each([
  [200, "a correct answer", () => send("/api/v1/users")],
  [400, "a JSON that is not closed", () => post('{"email":')],
  [404, "a route that does not exist", () => send("/api/v1/nothing")],
  [500, "a failure", () => send("/api/v1/failure")],
])("a %i has the security headers, and no copy of it is kept: %s", async (status, _, request) => {
  const response = await request();

  expect(response.status).toBe(status);
  expect(Object.fromEntries(response.headers)).toMatchObject({
    "strict-transport-security": expect.stringContaining("max-age="),
    "content-security-policy": expect.stringContaining("default-src 'self'"),
    "x-frame-options": "SAMEORIGIN",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  expect(response.headers.has("X-Powered-By")).toBe(false);
});

test("no answer says what the API is made with, even if the address cannot be read", async () => {
  // Express answers this one by itself, and fetch cannot send it.
  const [response] = await once(get({ port: port(), path: "http://[::1/" }), "response");

  expect(response.statusCode).toBe(404);
  expect(response.headers).not.toHaveProperty("x-powered-by");
});
