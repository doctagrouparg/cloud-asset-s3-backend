import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { createEncryption } from "./encryption.js";

const { encrypt, decrypt } = createEncryption(randomBytes(32));
const text = "un secreto con eñes";

test("reads what it encrypted, and it is never written the same way", () => {
  const encrypted = encrypt(text, "ana");

  expect(decrypt(encrypted, "ana")).toBe(text);
  expect(encrypt(text, "ana")).not.toBe(encrypted);
  expect(Buffer.from(encrypted, "base64url").includes("secreto")).toBe(false);
});

test("fails with the key of another environment", () => {
  const other = createEncryption(randomBytes(32));

  expect(() => other.decrypt(encrypt(text, "ana"), "ana")).toThrow();
});

test("fails in the row of another person", () => {
  expect(() => decrypt(encrypt(text, "ana"), "eva")).toThrow();
});

test("fails if any of its parts changed", () => {
  const bytes = Buffer.from(encrypt(text, "ana"), "base64url");

  for (const position of [0, 12, bytes.length - 1]) {
    const changed = Buffer.from(bytes);
    changed.writeUInt8(changed.readUInt8(position) ^ 1, position);
    expect(() => decrypt(changed.toString("base64url"), "ana")).toThrow();
  }
});
