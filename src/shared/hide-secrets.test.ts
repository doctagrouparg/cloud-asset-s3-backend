import { expect, test } from "vitest";
import { hideSecrets } from "./hide-secrets.js";

const hide = (value: unknown) => JSON.parse(hideSecrets(JSON.stringify({ value }))).value;

test.each([
  "password",
  "passwordHash",
  "pass",
  "client_secret",
  "secretAccessKey",
  "accessKeyId",
  "apiKey",
  "x-api-key",
  "API_KEY",
  "Authorization",
  "Cookie",
  "set-cookie",
  "X-CSRF-Token",
  "sessionId",
  "privateKey",
  "rawHeaders",
  "email",
  "originalName",
  "original_filename",
  "body",
  "buffer",
  "detail",
  "args",
])("hides the value of %s, however deep it is", (name) => {
  expect(hide({ request: [{ [name]: "a value" }] })).toEqual({ request: [{ [name]: "[hidden]" }] });
  expect(hide({ [name]: { or: ["any", "other", "thing"] } })).toEqual({ [name]: "[hidden]" });
});

test("hides the content of a file, whatever its name is", () => {
  expect(hide({ first: Buffer.from("content") })).toEqual({ first: "[hidden]" });
});

test.each([
  [
    "an API key",
    "The key cas3_live_not-a_Real1 was revoked",
    "The key cas3_live_[hidden] was revoked",
  ],
  ["the key of an administrator", "cas3_admin_test_notReal", "cas3_admin_test_[hidden]"],
  [
    "the token of a signed address",
    "https://example.com/s/key.1767225600.1.signature/project/asset/w400.webp",
    "https://example.com/s/[hidden]/project/asset/w400.webp",
  ],
  ["the permission of an upload", "PUT /uploads/not-real failed", "PUT /uploads/[hidden] failed"],
  [
    "what goes after the ? of an address",
    "Did https://example.com/list?q=ana.jpg&token=not-real answer? No",
    "Did https://example.com/list?[hidden] answer? No",
  ],
  [
    "the cookie of a session",
    "theme=dark; __Host-cloud_asset_s3_session=not-real; lang=es",
    "theme=dark; __Host-cloud_asset_s3_session=[hidden]; lang=es",
  ],
  [
    "the password of a connection",
    "Cannot use postgresql://app:n0t:re@l@postgres:5432/app",
    "Cannot use postgresql://app:[hidden]@postgres:5432/app",
  ],
  ["one without a user", "redis://:not-real@redis:6379", "redis://:[hidden]@redis:6379"],
  ["an email", "Cannot write to <ana.b+1@mail.example.com>.", "Cannot write to <[hidden]>."],
  [
    "the values of a query of Prisma",
    'Invalid `prisma.asset.create()` invocation:\n\n{\n  data: {\n    name: "ana.jpg",\n    size: "big"\n  }\n}\n\nArgument `size`: Expected Int',
    "Invalid `prisma.asset.create()` invocation:\n\n[hidden]\n\nArgument `size`: Expected Int",
  ],
  [
    "the row that made a migration fail",
    "ERROR: it is repeated\nDETAIL: Key (name)=(first\nana.jpg) is duplicated.\n\nThe end",
    "ERROR: it is repeated\nDETAIL: [hidden]\n\nThe end",
  ],
])("hides %s in the middle of a text", (_, text, expected) => {
  expect(hide(text)).toBe(expected);
  expect(hide({ err: { stack: [text] } })).toEqual({ err: { stack: [expected] } });
});

test("does not touch anything else", () => {
  const line = {
    requestId: "5d0c8a3e",
    projectId: "a1",
    path: "/api/v1/assets/b2",
    ms: 12,
    ok: true,
    err: {
      message: "fetch failed: http://localhost:3000/@scope",
      stack: "at next (/app/node_modules/.pnpm/router@2.3.0/node_modules/router/index.js:9:15)",
    },
    none: null,
  };
  expect(hide(line)).toEqual(line);
});
