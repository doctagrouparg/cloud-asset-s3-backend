import { expect, test } from "vitest";
import { createCsrf } from "./csrf.js";

test("with another secret, the same session has another token", () => {
  const tokenWith = (sessionSecret: string) =>
    createCsrf({ adminUrl: "https://admin.ejemplo.test", sessionSecret }).tokenOf("session");

  expect(tokenWith("develop")).toBe(tokenWith("develop"));
  expect(tokenWith("develop")).not.toBe(tokenWith("staging"));
});
