import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { Project } from "../src/modules/projects/projects.schemas.js";
import { ana, createUser, eva, signIn, startApi } from "./api.js";
import { runSql, together } from "./database.js";

vi.setConfig({ testTimeout: 30_000 });

const MB = 1024 * 1024;
const north = { name: "Tienda Norte", slug: "tienda-norte" };
const south = { name: "Tienda Sur", slug: "tienda-sur" };
const limits = { imageMaxBytes: 25 * MB, videoMaxBytes: 200 * MB, videoMaxSeconds: 300 };
const quotas = { storageBytes: 10 * 1024 * MB, assets: 10_000, videoMinutes: 60 };

const conflict = { status: 409, body: { error: { code: "CONFLICT" } } };
const editConflict = { status: 409, body: { error: { code: "EDIT_CONFLICT" } } };
const notValid = (...details: { field: string; message: unknown }[]) => ({
  status: 400,
  body: { error: { code: "VALIDATION_ERROR", details } },
});

// The API with Ana signed in, who is an ADMIN.
async function start() {
  const api = await startApi();
  const { id } = await createUser(api.db, { ...ana, role: "ADMIN" });
  const { send } = await signIn(api);

  const create = async (project: object) => {
    const { status, body } = await send("POST", "/projects", project);
    expect(status).toBe(201);
    return body.data as Project;
  };
  const get = async (id: string) => (await send("GET", `/projects/${id}`)).body.data as Project;
  const change = ({ id, updatedAt }: Project, body: object) =>
    send("PATCH", `/projects/${id}`, { updatedAt, ...body });
  // What was done with the projects.
  const records = async () => {
    const all = await api.db.orm.public.AuditLog.orderBy((it) => it.id.asc()).all();
    return all.filter(({ action }) => action.startsWith("project."));
  };
  return { api, userId: id, send, create, get, change, records };
}

test("an ADMIN creates two projects, and sees them in the list", async () => {
  const { send, create } = await start();

  // In this order, so that the one of the list is its own.
  const second = await create(south);
  const first = await create(north);

  expect(first).toEqual({
    id: expect.any(String),
    ...north,
    enabled: true,
    limits,
    quotas,
    browserUploadEnabled: false,
    createdAt: expect.any(String),
    updatedAt: expect.any(String),
  });
  expect(await send("GET", "/projects")).toMatchObject({
    status: 200,
    body: { data: [first, second], meta: { total: 2, totalPages: 1 } },
  });
  expect(await send("GET", "/projects?page=2&pageSize=1")).toMatchObject({
    body: { data: [second], meta: { total: 2, totalPages: 2 } },
  });
  expect(await send("GET", `/projects/${first.id}`)).toMatchObject({
    status: 200,
    body: { data: first, meta: {} },
  });
});

test("a VIEWER sees the projects, and cannot create or change them", async () => {
  const { api, send, create, get, records } = await start();
  const project = await create(north);
  await createUser(api.db, eva);
  const viewer = await signIn(api, eva.email);
  const forbidden = { status: 403, body: { error: { code: "FORBIDDEN" } } };
  const { updatedAt } = project;

  expect((await viewer.send("GET", "/projects")).body.data).toEqual([project]);
  expect((await viewer.send("GET", `/projects/${project.id}`)).body.data).toEqual(project);
  expect(await viewer.send("POST", "/projects", south)).toMatchObject(forbidden);
  expect(
    await viewer.send("PATCH", `/projects/${project.id}`, { updatedAt, name: "Otra" }),
  ).toMatchObject(forbidden);

  expect((await send("GET", "/projects")).body.data).toEqual([await get(project.id)]);
  expect(await records()).toHaveLength(1);
});

test("a slug belongs to one project only, also when two ask for it at once", async () => {
  const { send, records } = await start();

  const answers = await Promise.all([
    send("POST", "/projects", north),
    send("POST", "/projects", { ...south, slug: north.slug }),
  ]);

  const [created, rejected] = answers.toSorted((one, other) => one.status - other.status);
  expect(created?.status).toBe(201);
  expect(rejected).toMatchObject(conflict);
  expect((await send("GET", "/projects")).body.data).toEqual([created?.body.data]);
  // The one that failed is not in the audit log either.
  expect(await records()).toHaveLength(1);
});

test("a change cannot take the slug of another project", async () => {
  const { create, change, get, records } = await start();
  const [first, second] = [await create(north), await create(south)];

  expect(await change(second, { slug: north.slug })).toMatchObject(conflict);

  expect(await get(second.id)).toEqual(second);
  expect(await records()).toHaveLength(2);
  expect((await change(first, { slug: "tienda-del-norte" })).status).toBe(200);
  expect((await change(second, { slug: north.slug })).status).toBe(200);
});

test("the name and the slug have to be valid", async () => {
  const { send, create, change } = await start();
  const project = await create(north);
  const slug = [{ field: "slug", message: expect.stringContaining("letras minúsculas") }];

  for (const wrong of [
    "Tienda Norte!",
    "Tienda-norte",
    "tienda_norte",
    "tienda--norte",
    "-tienda",
    "tienda-",
    "tienda-ñandú",
    "tienda-sur\n",
    "",
  ]) {
    const answer = await send("POST", "/projects", { ...south, slug: wrong });
    expect(answer, wrong).toMatchObject(notValid(...slug));
  }
  expect(await change(project, { slug: "Tienda Norte!" })).toMatchObject(notValid(...slug));
  expect((await send("POST", "/projects", { ...south, slug: "a".repeat(64) })).status).toBe(400);
  expect((await send("POST", "/projects", { ...south, slug: "a".repeat(63) })).status).toBe(201);

  const name = { field: "name", message: "Falta el nombre" };
  expect(await send("POST", "/projects", { ...south, name: "  " })).toMatchObject(notValid(name));
  expect((await send("POST", "/projects", { ...south, name: "a".repeat(101) })).status).toBe(400);
  expect((await send("GET", "/projects")).body).toMatchObject({ meta: { total: 2 } });
});

test("a project can have lower limits than the platform, or the same, and never higher", async () => {
  const { send, create, change, get, records } = await start();
  const project = await create({ ...north, limits: { imageMaxBytes: 10 * MB } });
  expect(project.limits).toEqual({ ...limits, imageMaxBytes: 10 * MB });
  const [image, video, seconds] = [
    {
      field: "limits.imageMaxBytes",
      message: "El máximo de la plataforma es 25 MB (26214400 bytes)",
    },
    {
      field: "limits.videoMaxBytes",
      message: "El máximo de la plataforma es 200 MB (209715200 bytes)",
    },
    { field: "limits.videoMaxSeconds", message: "El máximo de la plataforma es 300 segundos" },
  ] as const;

  const tooBig = { imageMaxBytes: 30 * MB };
  expect(await send("POST", "/projects", { ...south, limits: tooBig })).toMatchObject(
    notValid(image),
  );
  expect(await change(project, { limits: tooBig })).toMatchObject(notValid(image));
  const above = {
    imageMaxBytes: limits.imageMaxBytes + 1,
    videoMaxBytes: limits.videoMaxBytes + 1,
    videoMaxSeconds: limits.videoMaxSeconds + 1,
  };
  expect(await change(project, { limits: above })).toMatchObject(notValid(image, video, seconds));
  for (const wrong of [0, -1, 1.5, "10", null]) {
    const answer = await change(project, { limits: { videoMaxSeconds: wrong } });
    expect(answer, `${wrong}`).toMatchObject(
      notValid({ field: "limits.videoMaxSeconds", message: expect.any(String) }),
    );
  }
  expect(await get(project.id)).toEqual(project);
  expect(await records()).toHaveLength(1);

  const { status, body } = await change(project, { limits });
  expect(status).toBe(200);
  expect(body.data).toMatchObject({ ...north, limits });
});

test("if the platform lowers a limit, it also counts for the projects that had a higher one", async () => {
  const { api, create, get } = await start();
  const project = await create({ ...north, limits: { videoMaxSeconds: 60 } });
  // As if the platform had let this project have them before.
  await runSql(api.ownerUrl, `UPDATE "Project" SET "imageMaxBytes" = ${50 * MB}`);

  expect((await get(project.id)).limits).toEqual({ ...limits, videoMaxSeconds: 60 });
  expect(await api.db.orm.public.Project.first()).toMatchObject({ imageMaxBytes: 50 * MB });
});

test("what cannot be changed here is rejected, instead of being ignored", async () => {
  const { send, create, change, get } = await start();
  const project = await create(north);

  for (const extra of [
    { enabled: false },
    { quotas: { assets: 1 } },
    { browserUploadEnabled: true },
    { limits: { imageMaxByte: 1 } },
  ]) {
    const answer = notValid({
      field: "limits" in extra ? "limits" : "body",
      message: expect.any(String),
    });
    expect(await change(project, extra), JSON.stringify(extra)).toMatchObject(answer);
    expect(await send("POST", "/projects", { ...south, ...extra })).toMatchObject(answer);
  }
  expect(await get(project.id)).toEqual(project);
});

test("changing a project does not change the others", async () => {
  const { create, change, get } = await start();
  const [first, second] = [await create(north), await create(south)];

  const { status, body } = await change(first, { limits: { imageMaxBytes: 5 * MB } });

  expect(status).toBe(200);
  expect(body.data).toEqual({
    ...first,
    limits: { ...limits, imageMaxBytes: 5 * MB },
    updatedAt: expect.any(String),
  });
  expect(await get(first.id)).toEqual(body.data);
  expect(await get(second.id)).toEqual(second);
});

test("two people change the same project at once, and the second one does not overwrite", async () => {
  const { api, create, change, get, records } = await start();
  const project = await create(north);

  const [first, second] = await together(api.ownerUrl, "Project", [
    () => change(project, { limits: { imageMaxBytes: 5 * MB } }),
    () => change(project, { name: "Otra" }),
  ]);

  expect(first?.status).toBe(200);
  expect(second).toMatchObject(editConflict);
  expect(await get(project.id)).toEqual(first?.body.data);
  expect(await records()).toHaveLength(2);
});

test("a change made after somebody else's is rejected, until the project is read again", async () => {
  const { api, create, change, get } = await start();
  const project = await create(north);
  // The clock of the server that changed it before was ahead.
  await runSql(api.ownerUrl, `UPDATE "Project" SET "updatedAt" = "updatedAt" + interval '1 hour'`);
  const seen = await get(project.id);

  expect((await change(seen, { name: "Norte" })).status).toBe(200);

  expect(await change(project, { name: "Otra" })).toMatchObject(editConflict);
  expect(await change(seen, { name: "Otra" })).toMatchObject(editConflict);
  const now = await get(project.id);
  expect(now.name).toBe("Norte");
  expect(Date.parse(now.updatedAt)).toBeGreaterThan(Date.parse(seen.updatedAt));
  expect((await change(now, { name: "Otra" })).status).toBe(200);
});

test("a change says which one it saw", async () => {
  const { send, create } = await start();
  const { id } = await create(north);

  for (const updatedAt of [undefined, "ayer", 1]) {
    expect(await send("PATCH", `/projects/${id}`, { updatedAt, name: "Otra" })).toMatchObject(
      notValid({ field: "updatedAt", message: expect.any(String) }),
    );
  }
});

test("the audit log has what each project started with, and what each change had and has", async () => {
  const { userId, create, change, records } = await start();
  const project = await create({ ...north, limits: { videoMaxSeconds: 60 } });
  const imageMaxBytes = 5 * MB;

  // The slug is the same one, so it is not a change.
  const { body } = await change(project, {
    name: "Norte",
    slug: north.slug,
    limits: { imageMaxBytes },
  });
  // Nothing of this is.
  const same = body.data as Project;
  const again = await change(same, { name: "Norte", limits: same.limits });

  expect(again).toMatchObject({ status: 200, body: { data: same } });
  const common = { actorId: userId, actorName: ana.email, resourceId: project.id };
  const all = await records();
  expect(all).toMatchObject([
    { ...common, projectId: project.id, action: "project.created" },
    { ...common, projectId: project.id, action: "project.updated" },
  ]);
  expect(all.map(({ changes }) => changes)).toEqual([
    {
      name: { to: "Tienda Norte" },
      slug: { to: "tienda-norte" },
      imageMaxBytes: { to: limits.imageMaxBytes },
      videoMaxBytes: { to: limits.videoMaxBytes },
      videoMaxSeconds: { to: 60 },
      quotaStorageBytes: { to: quotas.storageBytes },
      quotaAssets: { to: quotas.assets },
      quotaVideoMinutes: { to: quotas.videoMinutes },
    },
    {
      name: { from: "Tienda Norte", to: "Norte" },
      imageMaxBytes: { from: limits.imageMaxBytes, to: imageMaxBytes },
    },
  ]);
});

test("what cannot be recorded is not done", async () => {
  const { api, send, create, change, get } = await start();
  const project = await create(north);
  await runSql(
    api.ownerUrl,
    `ALTER TABLE "AuditLog" ADD CHECK ("action" <> 'project.created') NOT VALID`,
  );
  await runSql(
    api.ownerUrl,
    `ALTER TABLE "AuditLog" ADD CHECK ("action" <> 'project.updated') NOT VALID`,
  );

  expect((await send("POST", "/projects", south)).status).toBe(500);
  expect((await change(project, { name: "Otra" })).status).toBe(500);

  expect((await send("GET", "/projects")).body.data).toEqual([project]);
  expect(await get(project.id)).toEqual(project);
});

test("a project that does not exist is not found", async () => {
  const { send } = await start();
  const path = `/projects/${randomUUID()}`;
  const notFound = { status: 404, body: { error: { code: "NOT_FOUND" } } };

  expect(await send("GET", path)).toMatchObject(notFound);
  const updatedAt = new Date().toISOString();
  expect(await send("PATCH", path, { updatedAt, name: "Otra" })).toMatchObject(notFound);
  expect((await send("GET", "/projects/tienda-norte")).status).toBe(400);
});
