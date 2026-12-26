import { writeFile } from "node:fs/promises";
import { createDocument, type ZodOpenApiPathsObject } from "zod-openapi";
import { auditPaths } from "../src/modules/audit/index.js";
import { authPaths, csrfHeader, sessionCookie } from "../src/modules/auth/index.js";
import { projectsPaths } from "../src/modules/projects/index.js";

// The ones of each module. /health and /ready are not here: only Docker uses them.
export const paths = {
  ...authPaths,
  ...projectsPaths,
  ...auditPaths,
} satisfies ZodOpenApiPathsObject;

const limits = [
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minItems",
  "maxItems",
] as const;

// The contract of the API: what each route receives and what it answers. The types of the dashboard
// and of the SDK come from it.
export const createContract = (routes: ZodOpenApiPathsObject = paths) =>
  createDocument(
    {
      openapi: "3.1.0",
      // The version of the addresses, /api/v1. The one of the code changes without changing this.
      info: { title: "cloud-asset-s3", version: "1" },
      servers: [{ url: "/api/v1" }],
      components: {
        securitySchemes: {
          session: { type: "apiKey", in: "cookie", name: sessionCookie.name },
          csrf: { type: "apiKey", in: "header", name: csrfHeader },
        },
      },
      paths: routes,
    },
    {
      override: ({ jsonSchema, io }) => {
        if (io === "output") {
          // A new field in an answer breaks nobody, so the contract cannot say that there is no other.
          if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
          // Neither does a longer name: only what the client sends has limits.
          for (const limit of limits) delete jsonSchema[limit];
        }
        // The format is enough, and Zod can change how it checks it.
        if (jsonSchema.format) delete jsonSchema.pattern;
      },
    },
  );

export const contractFile = new URL("../openapi.json", import.meta.url);
export const toText = (contract: object) => `${JSON.stringify(contract, null, 2)}\n`;

// The tests import this file too.
if (import.meta.main) await writeFile(contractFile, toText(createContract()));
