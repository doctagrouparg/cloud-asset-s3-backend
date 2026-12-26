import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { OpenSession } from "../src/modules/auth/auth.schemas.js";
import type { Role } from "../src/modules/users/roles.js";
import { ana, createUser, eva, openBrowser, password, startApi } from "./api.js";
import { runSql, together } from "./database.js";

vi.setConfig({ testTimeout: 30_000 });

type Browser = ReturnType<typeof openBrowser>;
interface Answer {
  data: OpenSession[];
  meta: { total: number; totalPages: number };
}

const own = "/auth/sessions";
const notFound = { status: 404, body: { error: { code: "NOT_FOUND" } } };
const done = { status: 200, body: { data: null, meta: {} } };

const list = async ({ send }: Browser, path = own) => {
  const { status, body } = await send("GET", path);
  expect(status).toBe(200);
  return body as unknown as Answer;
};
const close = ({ send }: Browser, id: string) => send("DELETE", `${own}/${id}`);
// The ID of the one that this browser has.
const currentOf = async (browser: Browser) => {
  const { data } = await list(browser);
  return data.find(({ current }) => current)?.id ?? "";
};
const isIn = async (browser: Browser) => (await browser.getSession()).status === 200;

// The API with Ana, who is a SUPER_ADMIN, and Eva, with that role.
async function start(role: Role = "ADMIN") {
  const api = await startApi();
  const ids = {
    ana: (await createUser(api.db)).id,
    eva: (await createUser(api.db, { ...eva, role })).id,
  };
  const logIn = async ({ email }: { email: string } = ana, headers = {}) => {
    const browser = openBrowser(api.url);
    expect((await browser.logIn({ email, password }, headers)).status).toBe(200);
    return browser;
  };
  // What was done after everybody signed in.
  const records = async () => {
    const all = await api.db.orm.public.AuditLog.orderBy((it) => it.createdAt.asc()).all();
    return all
      .filter(({ action }) => action !== "user.logged_in")
      .map(({ action, actorId, resourceId }) => ({ action, actorId, resourceId }));
  };
  return { ...api, ids, logIn, records };
}

test("a person closes a session from another browser, and only that one ends", async () => {
  const { ids, logIn, records } = await start();
  const [here, there, other] = [await logIn(), await logIn(), await logIn()];

  expect(await close(here, await currentOf(there))).toMatchObject({
    ...done,
    setCookie: undefined,
  });

  expect(await there.getSession()).toMatchObject({ status: 401 });
  expect([await isIn(here), await isIn(other)]).toEqual([true, true]);
  expect((await list(here)).data).toHaveLength(2);
  expect(await records()).toEqual([
    { action: "user.sessions_closed", actorId: ids.ana, resourceId: ids.ana },
  ]);
});

test("closing the one in use is the same as signing out", async () => {
  const { ids, logIn, records } = await start();
  const [here, other] = [await logIn(), await logIn()];
  const copy = here.copy();

  const { status, setCookie } = await close(here, await currentOf(here));

  expect({ status, setCookie }).toEqual({
    status: 200,
    setCookie: expect.stringContaining("Expires=Thu, 01 Jan 1970 00:00:00 GMT"),
  });
  expect([await isIn(copy), await isIn(other)]).toEqual([false, true]);
  expect(await records()).toEqual([
    { action: "user.logged_out", actorId: ids.ana, resourceId: ids.ana },
  ]);
});

test("the list says where each one was opened and when it was used, and nothing secret", async () => {
  const { db, logIn, wait, now } = await start();
  await logIn(eva);
  const firstDay = now().toISOString();
  const there = await logIn(ana, { "User-Agent": "Phone", "X-Forwarded-For": "203.0.113.7" });
  wait({ hours: 1 });
  const secondDay = now().toISOString();
  const here = await logIn(ana, { "User-Agent": "Laptop", "X-Forwarded-For": "203.0.113.8" });
  wait({ hours: 1 });
  await there.getSession();

  const id = expect.any(String);
  const { data, meta } = await list(here);
  expect({ data, meta }).toEqual({
    data: [
      {
        id,
        ip: "203.0.113.8",
        userAgent: "Laptop",
        createdAt: secondDay,
        lastUsedAt: now().toISOString(),
        current: true,
      },
      {
        id,
        ip: "203.0.113.7",
        userAgent: "Phone",
        createdAt: firstDay,
        lastUsedAt: now().toISOString(),
        current: false,
      },
    ],
    meta: { total: 2, totalPages: 1 },
  });
  const hashes = (await db.orm.public.Session.all()).map(({ tokenHash }) => tokenHash);
  expect(hashes).toHaveLength(3);
  for (const secret of [here.token(), there.token(), ...hashes]) {
    expect(secret).toEqual(expect.any(String));
    expect(JSON.stringify(data)).not.toContain(secret);
  }
});

// The other one is still in the database: signing in is what deletes it.
async function expectEnded(id: string, here: Browser) {
  expect(await list(here)).toMatchObject({ data: [{ current: true }], meta: { total: 1 } });
  expect(await close(here, id)).toMatchObject(notFound);
  expect(await isIn(here)).toBe(true);
}

test("one that was not used in 8 hours is not there", async () => {
  const { logIn, wait } = await start();
  const [unused, here] = [await logIn(), await logIn()];
  const id = await currentOf(unused);

  wait({ hours: 7 });
  expect(await isIn(here)).toBe(true);
  wait({ hours: 1 });

  await expectEnded(id, here);
});

test("one that was opened 7 days ago is not there, even if it was always used", async () => {
  const { logIn, wait } = await start();
  const old = await logIn();
  const id = await currentOf(old);
  wait({ hours: 1 });
  const here = await logIn();
  expect(await isIn(old)).toBe(true);
  for (let hour = 1; hour < 162; hour += 7) {
    wait({ hours: 7 });
    expect([await isIn(old), await isIn(here)]).toEqual([true, true]);
  }
  wait({ hours: 6 });

  await expectEnded(id, here);
});

test("nobody closes the session of another person as if it were its own", async () => {
  const { logIn, records } = await start();
  const [ofAna, ofEva] = [await logIn(), await logIn(eva)];

  const other = await close(ofEva, await currentOf(ofAna));
  const invented = await close(ofEva, randomUUID());

  expect(other).toMatchObject(notFound);
  // The same answer, so that it does not say that it exists.
  expect(other.body.error).toEqual({ ...invented.body.error, requestId: other.requestId });
  expect([await isIn(ofAna), await isIn(ofEva)]).toEqual([true, true]);
  expect(await records()).toEqual([]);
});

test("a SUPER_ADMIN sees and closes the ones of another person", async () => {
  const { ids, logIn, records } = await start();
  const [admin, ...others] = [await logIn(), await logIn(eva), await logIn(eva)];
  const ofEva = `/users/${ids.eva}/sessions`;

  const { data, meta } = await list(admin, ofEva);
  expect(data.map(({ current }) => current)).toEqual([false, false]);
  expect(meta).toEqual({ total: 2, totalPages: 1 });
  // The second time there is nothing to close, and nothing to write down.
  expect(await admin.send("DELETE", ofEva)).toMatchObject(done);
  expect(await admin.send("DELETE", ofEva)).toMatchObject(done);

  for (const other of others) expect(await isIn(other)).toBe(false);
  expect(await isIn(admin)).toBe(true);
  expect(await records()).toEqual([
    { action: "user.sessions_closed", actorId: ids.ana, resourceId: ids.eva },
  ]);
});

test("somebody without sessions has an empty list, and somebody who does not exist a 404", async () => {
  const { db, ids, logIn } = await start();
  const { send, ...rest } = await logIn();
  await db.orm.public.User.where({ id: ids.eva }).updateAndCount({ enabled: false });

  const empty = { data: [], meta: { total: 0, totalPages: 0 } };
  expect(await list({ send, ...rest }, `/users/${ids.eva}/sessions`)).toEqual(empty);
  expect(await send("DELETE", `/users/${ids.eva}/sessions`)).toMatchObject(done);
  for (const method of ["GET", "DELETE"]) {
    expect(await send(method, `/users/${randomUUID()}/sessions`)).toMatchObject(notFound);
  }
});

test.each(["ADMIN", "VIEWER"] as const)("a %s only sees and closes its own", async (role) => {
  const { ids, logIn } = await start(role);
  const [admin, eva1, eva2] = [await logIn(), await logIn(eva), await logIn(eva)];

  for (const method of ["GET", "DELETE"]) {
    expect(await eva1.send(method, `/users/${ids.ana}/sessions`)).toMatchObject({ status: 403 });
  }

  expect(await isIn(admin)).toBe(true);
  expect((await list(eva1)).data).toHaveLength(2);
  expect(await close(eva1, await currentOf(eva2))).toMatchObject(done);
  expect(await isIn(eva2)).toBe(false);
});

test("the pages have every session once, from the newest to the oldest", async () => {
  const { db, ids, logIn, now } = await start();
  const browser = await logIn();
  // Every seven have the same date, so that a page ends between two of them.
  for (let index = 0; index < 44; index++) {
    const createdAt = new Date(now().getTime() - 1000 * Math.floor(index / 7));
    const rest = { userId: ids.ana, createdAt, lastUsedAt: now() };
    await db.orm.public.Session.create({ ...rest, tokenHash: `${index}` });
  }
  const expected = (await db.orm.public.Session.all())
    .toSorted((a, b) => Number(b.createdAt) - Number(a.createdAt) || (a.id < b.id ? 1 : -1))
    .map(({ id }) => id);

  const pages = [
    await list(browser),
    await list(browser, `${own}?page=2`),
    await list(browser, `${own}?page=3`),
    await list(browser, `${own}?page=4`),
    await list(browser, `${own}?page=1000000&pageSize=100`),
  ];

  expect(pages.map(({ data }) => data.length)).toEqual([20, 20, 5, 0, 0]);
  expect(pages.flatMap(({ data }) => data.map(({ id }) => id))).toEqual(expected);
  expect(pages.map(({ meta }) => meta)).toEqual([
    ...Array(4).fill({ total: 45, totalPages: 3 }),
    { total: 45, totalPages: 1 },
  ]);
  expect((await list(browser, `${own}?pageSize=100`)).data).toHaveLength(45);
});

test("what is not valid gets a 400, and says which one it is", async () => {
  const { ids, logIn } = await start();
  const { send } = await logIn();
  const ofEva = `/users/${ids.eva}/sessions`;
  const wrong: [method: string, path: string, field: string][] = [
    ...["", "0", "-1", "1.5", "many", "1000001"].map((page): [string, string, string] => [
      "GET",
      `${own}?page=${page}`,
      "page",
    ]),
    ["GET", `${own}?page=1&page=2`, "page"],
    ["GET", `${own}?pageSize=0`, "pageSize"],
    ["GET", `${ofEva}?pageSize=101`, "pageSize"],
    ["DELETE", `${own}/1`, "id"],
    ["GET", "/users/1/sessions", "id"],
    ["DELETE", "/users/1/sessions", "id"],
  ];

  for (const [method, path, field] of wrong) {
    expect(await send(method, path), `${method} ${path}`).toMatchObject({
      status: 400,
      body: { error: { code: "VALIDATION_ERROR", details: [{ field }] } },
    });
  }
});

test("closing them twice at once leaves one record", async () => {
  const { ownerUrl, ids, logIn, records } = await start();
  const [admin, there] = [await logIn(), await logIn()];
  await logIn(eva);
  const id = await currentOf(there);

  const closeOne = () => close(admin, id);
  const ofOne = await together(ownerUrl, "Session", [closeOne, closeOne]);
  const closeAll = () => admin.send("DELETE", `/users/${ids.eva}/sessions`);
  const ofAll = await together(ownerUrl, "Session", [closeAll, closeAll]);

  // Any of the two can be the first.
  expect(ofOne.map(({ status }) => status).sort()).toEqual([200, 404]);
  expect(ofAll.map(({ status }) => status)).toEqual([200, 200]);
  expect(await records()).toEqual([
    { action: "user.sessions_closed", actorId: ids.ana, resourceId: ids.ana },
    { action: "user.sessions_closed", actorId: ids.ana, resourceId: ids.eva },
  ]);
});

test("without its record, no session is closed", async () => {
  const { ownerUrl, ids, logIn } = await start();
  const [here, there, ofEva] = [await logIn(), await logIn(), await logIn(eva)];
  const paths = [
    `${own}/${await currentOf(here)}`,
    `${own}/${await currentOf(there)}`,
    `/users/${ids.eva}/sessions`,
  ];
  await runSql(ownerUrl, `ALTER TABLE "AuditLog" ADD CHECK (false) NOT VALID`);

  for (const path of paths) {
    expect(await here.send("DELETE", path)).toMatchObject({ status: 500, setCookie: undefined });
  }

  for (const browser of [here, there, ofEva]) expect(await isIn(browser)).toBe(true);
});
