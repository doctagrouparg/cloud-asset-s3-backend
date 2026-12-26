import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import { describeRoute } from "../../shared/contract.js";

// What comes in.
export const exampleParamsSchema = z.object({ id: z.uuid() });

// What goes out.
export const exampleSchema = z.object({ id: z.uuid(), name: z.string() });

export type Example = z.infer<typeof exampleSchema>;

// What the contract says of each route. scripts/openapi.ts has the ones of all the modules.
export const examplesPaths = {
  "/examples/{id}": {
    get: describeRoute({
      summary: "Gets an example",
      access: "projects:read",
      params: exampleParamsSchema,
      data: exampleSchema,
      errors: ["NOT_FOUND"],
    }),
  },
} satisfies ZodOpenApiPathsObject;
