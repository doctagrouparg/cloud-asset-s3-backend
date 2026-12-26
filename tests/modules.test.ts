import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";

// The part of "pnpm run lint" that checks the modules. When it does not know the version of
// TypeScript, it reads no file and says that everything is fine: these tests would fail.
const { scripts } = JSON.parse(await readFile("package.json", "utf8"));
const [command] = scripts.lint.match(/depcruise .+/);

// A copy of the project, to make the mistakes there.
const project = await mkdtemp(join(tmpdir(), "cloud-asset-s3-"));

const check = () => {
  const options = { cwd: project, shell: true, encoding: "utf8" } as const;
  const { status, stdout } = spawnSync(`node_modules/.bin/${command}`, options);
  return { status, output: stripVTControlCharacters(stdout) };
};

// Creates a module as a person would: the sample, with another name.
async function createModule(name: string) {
  const sample = "src/modules/examples";
  const folder = join(project, "src/modules", name);

  await mkdir(folder);
  for (const file of await readdir(sample)) {
    const code = await readFile(join(sample, file), "utf8");
    await writeFile(
      join(folder, file.replace("examples", name)),
      code.replaceAll("examples", name),
    );
  }
}

// Adds a line to a file until the test ends.
async function add(file: string, line: string) {
  const path = join(project, file);
  const code = await readFile(path, "utf8");

  onTestFinished(() => writeFile(path, code));
  await writeFile(path, `${line}\n${code}`);
}

beforeAll(async () => {
  for (const name of [".dependency-cruiser.ts", "package.json", "tsconfig.json", "src"]) {
    await cp(name, join(project, name), { recursive: true });
  }
  await symlink(resolve("node_modules"), join(project, "node_modules"));

  // The ones that already exist are the real ones.
  const existing = await readdir("src/modules");
  for (const name of ["assets", "audit", "folders", "projects", "settings", "uploads", "usage"]) {
    if (!existing.includes(name)) await createModule(name);
  }
});
afterAll(() => rm(project, { recursive: true }));

test("a module can use the index of the ones in its list, and the API the one of any", async () => {
  await add("src/modules/assets/assets.service.ts", 'import "../folders/index.js";');
  for (const name of ["audit", "settings", "usage"]) {
    await add("src/modules/folders/folders.service.ts", `import "../${name}/index.js";`);
  }
  await add("src/app.ts", 'import "./modules/assets/index.js";');
  await add("src/entrypoints/scheduler.ts", 'import "../modules/uploads/index.js";');

  const { status, output } = check();
  expect(status, output).toBe(0);
});

test.each([
  ["import { createFoldersRepository } from", ";"],
  ["import type { FoldersRepository } from", ";"],
  ["export * from", ";"],
  ["export const load = () => import(", ");"],
])("a module cannot use a file of another that is not its index: %s", async (start, end) => {
  const line = `${start} "../folders/folders.repository.js"${end}`;
  await add("src/modules/assets/assets.service.ts", line);

  const { status, output } = check();
  expect(status).not.toBe(0);
  expect(output).toContain(
    "error only-the-index: src/modules/assets/assets.service.ts → src/modules/folders/folders.repository.ts",
  );
});

test.each([
  ["folders", "uploads"],
  ["assets", "projects"],
  ["audit", "projects"],
  ["settings", "audit"],
  ["usage", "folders"],
])("%s cannot use %s, because it is not in its list", async (name, other) => {
  await add(`src/modules/${name}/${name}.service.ts`, `import "../${other}/index.js";`);

  const { status, output } = check();
  expect(status).not.toBe(0);
  expect(output).toContain(
    `error what-${name}-can-use: src/modules/${name}/${name}.service.ts → src/modules/${other}/index.ts`,
  );
});

test.each([[["assets", "folders"]], [["assets", "folders", "projects"]]])(
  "%s cannot use each other in a circle",
  async (names) => {
    for (const [index, name] of names.entries()) {
      const next = names[index + 1] ?? names[0];
      await add(`src/modules/${name}/${name}.service.ts`, `import "../${next}/index.js";`);
    }

    const { status, output } = check();
    expect(status).not.toBe(0);
    const [, cycle] = output.split("error no-cycles:");
    for (const name of names) expect(cycle).toContain(`src/modules/${name}/${name}.service.ts`);
  },
);

test("a module that is not in the list is rejected, even if nobody uses it", async () => {
  onTestFinished(() => rm(join(project, "src/modules/banners"), { recursive: true }));
  await createModule("banners");

  const { status, output } = check();
  expect(status).not.toBe(0);
  expect(output).toContain("error unknown-module: src/modules/banners/");
});

test("the API cannot use an internal file of a module either", async () => {
  await add("src/app.ts", 'import "./modules/folders/folders.service.js";');

  const { status, output } = check();
  expect(status).not.toBe(0);
  expect(output).toContain(
    "error only-the-index-from-outside: src/app.ts → src/modules/folders/folders.service.ts",
  );
});

test("a module cannot get to another one through a shared file", async () => {
  await add("src/shared/responses.ts", 'import "../modules/uploads/index.js";');

  const { status, output } = check();
  expect(status).not.toBe(0);
  expect(output).toContain(
    "error who-can-use-modules: src/shared/responses.ts → src/modules/uploads/index.ts",
  );
});
