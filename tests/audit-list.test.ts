import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { AuditRecord } from "../src/modules/audit/audit.schemas.js";
import { createAuditModule, system } from "../src/modules/audit/index.js";
import type { Role } from "../src/modules/users/roles.js";
import { withIds } from "../src/shared/logger.js";
import { createUser, openBrowser, password, startApi } from "./api.js";
import { runSql } from "./database.js";

vi.setConfig({ testTimeout: 30_000 });

interface Answer {
  data: AuditRecord[];
  meta: { nextCursor?: string };
}

// The API with somebody signed in, and without the record of that.
async function startSignedIn(role: Role = "ADMIN") {
  const api = await startApi();
  const email = "persona@ejemplo.test";
  await createUser(api.db, { email, name: "Persona", role });
  const { logIn, send } = openBrowser(api.url);
  expect((await logIn({ email, password })).status).toBe(200);
  await runSql(api.ownerUrl, 'DELETE FROM "AuditLog"');

  const ask = (query: Record<string, string>) =>
    send("GET", `/audit-logs?${new URLSearchParams(query)}`);
  const list = async (query: Record<string, string> = {}) => {
    const { status, body } = await ask(query);
    expect(status).toBe(200);
    return body as unknown as Answer;
  };
  // Adds one, as if it had happened then.
  const add = (fields: Partial<typeof base> = {}) =>
    api.db.orm.public.AuditLog.create({ ...base, ...fields });
  return { ...api, ask, list, add };
}

const base = {
  actorType: "USER" as const,
  actorId: randomUUID() as string,
  actorName: "ana@ejemplo.test",
  projectId: randomUUID() as string | null,
  action: "user.created",
  resourceId: "1",
  requestId: "1",
  createdAt: new Date("2026-12-10T12:00:00Z"),
};

const idsOf = ({ data }: Answer) => data.map(({ id }) => id);

test("the pages have every record once, from the newest to the oldest, even if others are added", async () => {
  const { list, add } = await startSignedIn();
  // Every seven have the same date, so that a page ends between two of them.
  const added = await Promise.all(
    Array.from({ length: 120 }, (_, index) =>
      add({ createdAt: new Date(Date.UTC(2026, 11, 10, 12, 0, Math.floor(index / 7))) }),
    ),
  );
  const expected = added
    .toSorted((a, b) => Number(b.createdAt) - Number(a.createdAt) || (a.id < b.id ? 1 : -1))
    .map(({ id }) => id);

  const pages = [await list()];
  while (pages.at(-1)?.meta.nextCursor) {
    await add({ createdAt: new Date() });
    pages.push(await list({ cursor: `${pages.at(-1)?.meta.nextCursor}` }));
  }

  expect(pages.map(({ data }) => data.length)).toEqual([50, 50, 20]);
  expect(pages.flatMap(idsOf)).toEqual(expected);
  expect(pages.at(-1)?.meta).toEqual({});
});

test("the last page has no cursor, also when it is full", async () => {
  const { list, add } = await startSignedIn();
  for (const second of [1, 2, 3, 4]) await add({ createdAt: new Date(second * 1000) });

  const first = await list({ limit: "2" });
  const second = await list({ limit: "2", cursor: `${first.meta.nextCursor}` });

  expect([first, second].map(({ data }) => data.map(({ createdAt }) => createdAt))).toEqual([
    ["1970-01-01T00:00:04.000Z", "1970-01-01T00:00:03.000Z"],
    ["1970-01-01T00:00:02.000Z", "1970-01-01T00:00:01.000Z"],
  ]);
  expect(second.meta).toEqual({});
});

test("each filter leaves out the others, and all of them together too", async () => {
  const { list, add } = await startSignedIn();
  const from = "2026-12-10T00:00:00Z";
  const to = "2026-12-17T00:00:00Z";
  const { projectId, actorId, action } = base;
  const inside = await add();
  // It counts from that moment on.
  const atTheStart = await add({ createdAt: new Date(from) });
  const others = {
    projectId: [await add({ projectId: randomUUID() }), await add({ projectId: null })],
    actorId: [await add({ actorId: randomUUID() })],
    action: [await add({ action: "user.created.later" })],
    from: [await add({ createdAt: new Date("2026-12-09T23:59:59.999Z") })],
    to: [await add({ createdAt: new Date(to) })],
  };
  const all = [inside, atTheStart, ...Object.values(others).flat()].map(({ id }) => id);

  const filters = { projectId: `${projectId}`, actorId, action, from, to };
  for (const [name, value] of Object.entries(filters)) {
    const left = others[name as keyof typeof others].map(({ id }) => id);
    const found = idsOf(await list({ [name]: value }));
    expect(found.toSorted(), name).toEqual(all.filter((id) => !left.includes(id)).sort());
  }
  expect(idsOf(await list(filters))).toEqual([inside.id, atTheStart.id]);
  // The cursor does not change what the filters leave out.
  const { meta } = await list({ ...filters, limit: "1" });
  expect(idsOf(await list({ ...filters, cursor: `${meta.nextCursor}` }))).toEqual([atTheStart.id]);
});

test("a filter that finds nothing gets an empty list, without a cursor", async () => {
  const { list, add } = await startSignedIn();
  await add();

  expect(await list({ action: "user.none" })).toEqual({ data: [], meta: {} });
});

test("a record says who it was, even if that user is not there anymore", async () => {
  const { db, list } = await startSignedIn();
  const { User } = db.orm.public;
  const { id, email } = await createUser(db);
  const actor = { type: "USER", id, name: email, ip: "203.0.113.7" } as const;
  const changes = { role: { from: "VIEWER", to: "ADMIN" }, enabled: { to: true } };
  const { record } = createAuditModule({ db }).service;
  const { action, projectId, resourceId } = { ...base, action: "user.created" as const };
  await withIds({ requestId: "one" }, () =>
    record({ actor, action, resourceId, projectId, changes }),
  );

  await User.where({ id }).deleteAndCount();

  const { data } = await list({ actorId: id });
  expect(data).toEqual([
    {
      id: expect.any(String),
      createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      actor,
      action,
      resourceId,
      projectId,
      changes,
      requestId: "one",
    },
  ]);
});

test("what nobody asked for says that it was the system", async () => {
  const { db, list } = await startSignedIn();
  const { record } = createAuditModule({ db }).service;
  await record({ actor: system, action: "user.created", resourceId: undefined, projectId: null });

  const { data } = await list();
  expect(data).toMatchObject([
    {
      actor: { type: "SYSTEM", id: null, name: system.name, ip: null },
      resourceId: null,
      projectId: null,
      changes: null,
    },
  ]);
});

test("a VIEWER does not see it", async () => {
  const { ask } = await startSignedIn("VIEWER");

  expect(await ask({})).toMatchObject({ status: 403, body: { error: { code: "FORBIDDEN" } } });
});

test("what is not valid gets a 400, and says which one it is", async () => {
  const { ask } = await startSignedIn();
  const cursorOf = (text: string) => Buffer.from(text).toString("base64url");
  const wrong: [name: string, ...values: string[]][] = [
    [
      "cursor",
      "",
      "invented",
      cursorOf("2026-12-10T12:00:00.000Z"),
      cursorOf(`yesterday ${randomUUID()}`),
      cursorOf("2026-12-10T12:00:00.000Z 1"),
    ],
    ["from", "", "2026-12-10", "2026-02-30T00:00:00Z", "10/12/2026"],
    ["to", "", "2026-12-10T12:00:00", "tomorrow"],
    ["limit", "", "0", "101", "1.5", "many"],
    ["projectId", "", "tienda-norte"],
    ["actorId", "", "ana@ejemplo.test"],
    // PostgreSQL does not accept the first one.
    ["action", "user\0created", ""],
  ];

  for (const [name, ...values] of wrong) {
    for (const value of values) {
      expect(await ask({ [name]: value }), `${name}=${value}`).toMatchObject({
        status: 400,
        body: { error: { code: "VALIDATION_ERROR", details: [{ field: name }] } },
      });
    }
  }
});
