import { expect, test } from "vitest";
import { newUserSchema, passwordSchema } from "./users.schemas.js";

const reasons = (password: string) =>
  passwordSchema.safeParse(password).error?.issues.map(({ message }) => message);

test("accepts a password of 12 characters, without asking for symbols or numbers", () => {
  expect(reasons("tres palabra")).toBeUndefined();
});

test("rejects one of 11 characters", () => {
  expect(reasons("dos palabra")).toEqual([expect.stringContaining("12 caracteres")]);
});

test.each(["123456789012", "qwertyuiop123", "QwertyUiop123"])(
  "rejects %s: it is common",
  (password) => {
    expect(reasons(password)).toEqual([expect.stringContaining("más comunes")]);
  },
);

test("keeps the email in lower case, and the name without spaces around", () => {
  const user = { email: "Admin@Ejemplo.test", name: " Ana ", password: "una-buena-clave" };

  expect(newUserSchema.parse(user)).toEqual({ ...user, email: "admin@ejemplo.test", name: "Ana" });
});

test("rejects what is not an email, and an empty name", () => {
  const user = { email: "admin", name: " ", password: "una-buena-clave" };

  const issues = newUserSchema.safeParse(user).error?.issues;

  expect(issues?.map(({ path }) => path)).toEqual([["email"], ["name"]]);
});
