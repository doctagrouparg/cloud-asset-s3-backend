import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import { describeRoute } from "../../shared/contract.js";
import { cursorMetaSchema, cursorQuery } from "../../shared/cursor.js";

const dateSchema = z.iso.datetime().transform((date) => new Date(date));

export const recordsQuerySchema = z.object({
  projectId: z.uuid().optional(),
  actorId: z.uuid().optional().meta({ description: "The ID of the user, or of the API key" }),
  // Not only the ones of today: there can be records of one that does not exist anymore.
  action: z
    .string()
    .regex(/^[\w.-]+$/, "La acción no es válida")
    .optional()
    .meta({ description: 'Like "user.created"' }),
  from: dateSchema.optional().meta({ description: "From that moment on" }),
  to: dateSchema.optional().meta({ description: "Before that moment" }),
  ...cursorQuery,
});

export type RecordsQuery = z.infer<typeof recordsQuerySchema>;

export const recordSchema = z
  .object({
    id: z.uuid(),
    createdAt: z.iso.datetime(),
    actor: z.object({
      type: z.enum(["USER", "API_KEY", "SYSTEM"]),
      id: z.uuid().nullable().meta({
        description: "Null if it was the system, or somebody who is not registered",
      }),
      name: z.string().nullable().meta({
        description: "As it was then: the email of the user, or the name of the key",
      }),
      ip: z.string().nullable(),
    }),
    action: z.string().meta({ description: "Its first part says what resourceId is" }),
    resourceId: z.string().nullable(),
    projectId: z.uuid().nullable().meta({ description: "Null if it is not about a project" }),
    changes: z
      .record(z.string(), z.object({ from: z.unknown().optional(), to: z.unknown().optional() }))
      .nullable()
      .meta({ description: "Of each field that changed, what it had and what it has" }),
    requestId: z.string(),
  })
  .meta({ id: "AuditRecord" });

export type AuditRecord = z.infer<typeof recordSchema>;

// What the contract says of each route.
export const auditPaths = {
  "/audit-logs": {
    get: describeRoute({
      summary: "Lists who did what, from the newest to the oldest",
      access: "audit:read",
      query: recordsQuerySchema,
      data: z.array(recordSchema),
      meta: cursorMetaSchema,
    }),
  },
} satisfies ZodOpenApiPathsObject;
