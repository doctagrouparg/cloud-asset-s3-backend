import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";

const manifest = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
) as Record<string, unknown>;

test("pins pnpm and Node.js", () => {
  expect(manifest.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
  expect(manifest.engines).toEqual({ node: expect.stringMatching(/^\d+\.\d+\.\d+$/) });
});

test("runs the scripts on the same Node.js version that it declares", () => {
  expect(manifest.devEngines).toMatchObject({
    runtime: { version: (manifest.engines as { node: string }).node },
  });
});

test("builds the image on that same version of Node.js", async () => {
  const dockerfile = await readFile(new URL("../Dockerfile", import.meta.url), "utf8");
  const { node } = manifest.engines as { node: string };

  expect(dockerfile.match(/^FROM node:[\d.]+/gm)).toEqual([`FROM node:${node}`]);
});

test("declares exact versions of its direct dependencies", () => {
  const declared = { ...(manifest.dependencies ?? {}), ...(manifest.devDependencies ?? {}) };

  for (const [name, version] of Object.entries(declared)) {
    expect(version, name).toMatch(/^\d+\.\d+\.\d+(-[\w.]+)?$/);
  }
});
