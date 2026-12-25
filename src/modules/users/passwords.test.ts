import { argon2Sync } from "node:crypto";
import { expect, test } from "vitest";
import { checkPassword, hashPassword } from "./passwords.js";

test("the hash says how it was made, and it is the one of that password", async () => {
  const hash = await hashPassword("una-buena-clave");

  const [, , version, settings, nonce, tag] = hash.split("$");
  expect(hash).toMatch(/^\$argon2id\$/);
  expect([version, settings]).toEqual(["v=19", "m=65536,t=3,p=4"]);
  // Only with what the hash says, as another program would do it.
  const expected = argon2Sync("argon2id", {
    message: "una-buena-clave",
    nonce: Buffer.from(`${nonce}`, "base64"),
    memory: 65_536,
    passes: 3,
    parallelism: 4,
    tagLength: 32,
  });
  expect(Buffer.from(`${tag}`, "base64")).toEqual(expected);
});

test("the same password never has the same hash", async () => {
  expect(await hashPassword("una-buena-clave")).not.toBe(await hashPassword("una-buena-clave"));
});

test("an accent is the same, whichever way the keyboard writes it", async () => {
  const hash = await hashPassword("contrasen\u0303a-larga");

  expect(await checkPassword("contrase\u00f1a-larga", hash)).toBe(true);
  expect(await checkPassword("contrasena-larga", hash)).toBe(false);
});

test("a hash that was made with another cost still works", async () => {
  const nonce = Buffer.alloc(16, "nonce");
  const settings = { memory: 8_192, passes: 1, parallelism: 2, tagLength: 32 };
  const tag = argon2Sync("argon2id", { message: "una-buena-clave", nonce, ...settings });
  const hash = `$argon2id$v=19$m=8192,t=1,p=2$${nonce.toString("base64")}$${tag.toString("base64")}`;

  expect(await checkPassword("una-buena-clave", hash)).toBe(true);
  expect(await checkPassword("otra-buena-clave", hash)).toBe(false);
});

test("without a hash, no password is right", async () => {
  expect(await checkPassword("una-buena-clave")).toBe(false);
});
