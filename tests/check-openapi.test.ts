import { execFile } from "node:child_process";
import { appendFile, copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, expect, test, vi } from "vitest";
import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import { createContract, toText } from "../scripts/openapi.js";
import { describeRoute } from "../src/shared/contract.js";

vi.setConfig({ testTimeout: 30_000 });
// Neither the hooks nor the signature of who runs the tests.
vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");

const folders = await mkdtemp(join(tmpdir(), "contract-"));
afterAll(() => rm(folders, { recursive: true }));

const script = fileURLToPath(new URL("../scripts/check-openapi.ts", import.meta.url));
const acceptedFile = "BREAKING_CHANGES.md";

type Contract = ReturnType<typeof createContract>;

// A repository with only what the control looks at.
async function createRepository() {
  const folder = await mkdtemp(join(folders, "repository-"));

  const run = (program: string, args: string[], cwd = folder) =>
    new Promise<{ code: unknown; output: string }>((resolve) => {
      execFile(program, args, { cwd }, (error, stdout, stderr) => {
        resolve({ code: error ? error.code : 0, output: stdout + stderr });
      });
    });
  const git = async (...args: string[]) => {
    const { code, output } = await run("git", args);
    expect(code, output).toBe(0);
  };
  const write = (contract: Contract) => writeFile(join(folder, "openapi.json"), toText(contract));

  await git("init");
  await git("config", "user.name", "Test");
  await git("config", "user.email", "test@ejemplo.test");
  await copyFile(new URL(`../${acceptedFile}`, import.meta.url), join(folder, acceptedFile));
  return {
    folder,
    git,
    write,
    async publish(version: string, contract: Contract) {
      await write(contract);
      await git("add", ".");
      await git("commit", "--message", version);
      await git("tag", version);
    },
    check: (cwd?: string) =>
      run(process.execPath, ["--import", import.meta.resolve("tsx"), script], cwd),
  };
}

type Route = Partial<Parameters<typeof describeRoute>[0]>;

const describe = (route: Route) =>
  describeRoute({ summary: "Something", access: "session", data: z.null(), ...route });
const contractWith = (route: Route, others: ZodOpenApiPathsObject = {}) =>
  createContract({ "/projects/{id}": { get: describe(route) }, ...others });

const answer = (fields: z.ZodRawShape): Route => ({ data: z.object(fields) });
const body = (fields: z.ZodRawShape): Route => ({ body: z.object(fields) });
const query = (fields: z.ZodRawShape): Route => ({ query: z.object(fields) });
const text = z.string();
const deprecated = { deprecated: true };

const compatible: [string, Route, Route][] = [
  ["no change", {}, {}],
  ["a new field in an answer", answer({}), answer({ slug: text })],
  ["a new optional field in a body", body({}), body({ slug: text.optional() })],
  ["a new optional parameter", {}, query({ page: text.optional() })],
  ["a new error", {}, { errors: ["NOT_FOUND"] }],
  [
    "a new value in a list of an answer",
    answer({ status: z.enum(["ACTIVE"]), old: z.enum(["ACTIVE"]).nullable() }),
    answer({
      status: z.enum(["ACTIVE", "DISABLED"]),
      old: z.enum(["ACTIVE", "DISABLED"]).nullable(),
    }),
  ],
  [
    "a longer text",
    { ...body({ slug: text.min(5).max(10) }), ...answer({ slug: text.min(5).max(10) }) },
    { ...body({ slug: text.min(1).max(20) }), ...answer({ slug: text.min(1).max(20) }) },
  ],
];

test.concurrent.for(compatible)("lets through %s", async ([, before, after]) => {
  const { publish, write, check } = await createRepository();
  await publish("v1.0.0", contractWith(before));
  await write(contractWith(after));

  const { code, output } = await check();

  expect(output).toContain("the one of v1.0.0");
  expect(code, output).toBe(0);
});

const breaking: [string, Route, Route, string][] = [
  [
    "another name for a field of an answer",
    answer({ name: text }),
    answer({ fullName: text }),
    "removed the required property `data/name` from the response",
  ],
  [
    "removing an optional field of an answer",
    answer({ slug: text.optional() }),
    answer({}),
    "removed the optional property `data/slug` from the response",
  ],
  [
    "removing a deprecated field of an answer",
    answer({ slug: text.meta(deprecated) }),
    answer({}),
    "`data/slug`",
  ],
  ["removing a field of a body", body({ slug: text.optional() }), body({}), "`slug`"],
  [
    "removing a deprecated field of a body",
    body({ slug: text.optional().meta(deprecated) }),
    body({}),
    "`slug`",
  ],
  ["removing a parameter", query({ page: text.optional() }), query({}), "`page`"],
  [
    "removing a deprecated parameter",
    query({ page: text.optional().meta({ param: deprecated }) }),
    query({}),
    "`page`",
  ],
  [
    "a parameter that was optional and now is required",
    query({ page: text.optional() }),
    query({ page: text }),
    "the `query` request parameter `page` became required",
  ],
  ["a new required field in a body", body({}), body({ slug: text }), "`slug`"],
  ["another type", answer({ size: text }), answer({ size: z.int() }), "`data/size`"],
  [
    "another type in the values of a record",
    answer({ sizes: z.record(text, text) }),
    answer({ sizes: z.record(text, z.int()) }),
    "`data/sizes",
  ],
  [
    "a field that now can be null",
    answer({ size: text }),
    answer({ size: text.nullable() }),
    "`data/size`",
  ],
  ["a stricter validation", body({ slug: text }), body({ slug: text.max(10) }), "`slug`"],
  ["asking for a session", { access: "public" }, { access: "session" }, "security"],
  ["asking for the CSRF token", {}, { change: true }, "security"],
  ["asking for a permission", {}, { access: "projects:read" }, "security"],
  ["another permission", { access: "projects:read" }, { access: "users:read" }, "security"],
];

test.concurrent.for(breaking)("stops %s", async ([, before, after, expected]) => {
  const { publish, write, check } = await createRepository();
  await publish("v1.0.0", contractWith(before));
  await write(contractWith(after));

  const { code, output } = await check();

  expect(output).toMatch(/^1 changes/m);
  expect(output).toContain("in API GET /projects/{id} ");
  expect(output).toContain(expected);
  expect(code, output).toBe(1);
});

test.concurrent("stops removing a route, even if it is deprecated", async () => {
  const { publish, write, check } = await createRepository();
  const others = {
    "/projects": { get: describe({}), post: { ...describe({}), ...deprecated }, put: describe({}) },
    "/folders": { get: describe({}) },
    "/old-folders": { get: { ...describe({}), ...deprecated } },
  };
  await publish("v1.0.0", contractWith({}, others));
  await write(contractWith({}, { "/projects": { get: describe({}) } }));

  const { code, output } = await check();

  expect(output).toMatch(/^4 changes/m);
  for (const route of ["POST /projects", "PUT /projects", "GET /folders", "GET /old-folders"]) {
    expect(output).toContain(`API ${route} API`);
  }
  expect(code, output).toBe(1);
});

test.concurrent("lets through only the changes that were accepted", async () => {
  const { folder, publish, write, check } = await createRepository();
  await publish("v1.0.0", contractWith({ ...answer({ name: text }), ...query({ page: text }) }));
  await write(contractWith(answer({ fullName: text })));

  const accept = async (search: string) => {
    const { code, output } = await check();
    expect(code, output).toBe(1);
    const line = output.split("\n").find((it) => it.includes(search));
    await appendFile(join(folder, acceptedFile), `\nWhy it was accepted.\n\n${line}\n`);
  };
  await accept("`data/name`");
  await accept("`page`");

  const { code, output } = await check();
  expect(code, output).toBe(0);
});

test.concurrent("compares with the last version, and not with what nobody published", async () => {
  const { publish, write, check, git } = await createRepository();
  await publish("v1.9.0", contractWith(answer({ name: text })));
  await publish("v1.10.0", contractWith(answer({})));
  await write(contractWith(answer({ slug: text })));
  await git("commit", "--all", "--message", "Not published");
  await write(contractWith(answer({})));

  const { code, output } = await check();

  expect(output).toContain("the one of v1.10.0");
  expect(code, output).toBe(0);
});

test.concurrent("has nothing to compare with until the first version", async () => {
  const { write, check } = await createRepository();
  await write(contractWith({}));

  const { code, output } = await check();

  expect(output).toContain("No version is published yet");
  expect(code, output).toBe(0);
});

test.concurrent("fails if it cannot see the versions", async () => {
  const { folder, publish, git, check } = await createRepository();
  await publish("v1.0.0", contractWith({}));
  await publish("v1.1.0", contractWith(answer({})));
  await git("clone", "--depth", "1", "--no-tags", pathToFileURL(folder).href, "shallow");

  const { code, output } = await check(join(folder, "shallow"));

  expect(output).toContain("Run git fetch --unshallow --tags");
  expect(code).toBe(1);
});
