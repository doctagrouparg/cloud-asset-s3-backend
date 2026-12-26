import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import { describeRoute } from "../../shared/contract.js";
import { pageMetaSchema, pageQuery } from "../../shared/pages.js";

export const projectParamsSchema = z.object({ id: z.uuid() });
export const projectsQuerySchema = z.object(pageQuery);

const limitSchema = z.int().min(1);
const limitsSchema = z.strictObject({
  imageMaxBytes: limitSchema.meta({ description: "Of each image" }),
  videoMaxBytes: limitSchema.meta({ description: "Of each video" }),
  videoMaxSeconds: limitSchema.meta({ description: "How long each video can be" }),
});

export type Limits = z.infer<typeof limitsSchema>;

const nameSchema = z.string().trim().min(1, "Falta el nombre").max(100);
const slugSchema = z
  .string()
  .max(63)
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    "El slug sólo lleva letras minúsculas sin acentos, números y guiones entre medio",
  )
  .meta({ description: "Short name, like tienda-norte. No other project can have it" });
const someLimitsSchema = limitsSchema.partial().meta({
  description: "None can be higher than the one of the platform",
});

// What comes in. These two are strict: if not, trying to change something that is not here, like the
// quotas, would answer that it was done.
export const newProjectSchema = z.strictObject({
  name: nameSchema,
  slug: slugSchema,
  limits: someLimitsSchema.optional().meta({
    description: "The ones that are missing are the ones of the platform, which are also the most",
  }),
});

export type NewProject = z.infer<typeof newProjectSchema>;

export const projectChangeSchema = z.strictObject({
  updatedAt: z.iso
    .datetime()
    .transform((date) => new Date(date))
    .meta({
      description:
        "The one that the project had when it was read. If somebody changed it since then, nothing changes and the answer is EDIT_CONFLICT",
    }),
  name: nameSchema.optional(),
  slug: slugSchema.optional(),
  limits: someLimitsSchema.optional(),
});

export type ProjectChange = z.infer<typeof projectChangeSchema>;

// What goes out.
export const projectSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    enabled: z.boolean(),
    limits: limitsSchema.meta({ description: "The ones that each file has to respect" }),
    quotas: z.object({
      storageBytes: z.int(),
      assets: z.int(),
      videoMinutes: z.int().meta({ description: "Of each month" }),
    }),
    browserUploadEnabled: z.boolean().meta({
      description: "If its files can be sent straight from a browser",
    }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime().meta({ description: "It goes in the next change" }),
  })
  .meta({ id: "Project" });

export type Project = z.infer<typeof projectSchema>;

// What the contract says of each route.
export const projectsPaths = {
  "/projects": {
    get: describeRoute({
      summary: "Lists the projects, sorted by slug",
      access: "projects:read",
      query: projectsQuerySchema,
      data: z.array(projectSchema),
      meta: pageMetaSchema,
    }),
    post: describeRoute({
      summary: "Creates a project, enabled and with the quotas of a new one",
      access: "projects:write",
      change: true,
      body: newProjectSchema,
      data: projectSchema,
      status: 201,
      errors: ["CONFLICT"],
    }),
  },
  "/projects/{id}": {
    get: describeRoute({
      summary: "Gets a project",
      access: "projects:read",
      params: projectParamsSchema,
      data: projectSchema,
      errors: ["NOT_FOUND"],
    }),
    patch: describeRoute({
      summary: "Changes the name, the slug or the limits of a project",
      access: "projects:write",
      change: true,
      params: projectParamsSchema,
      body: projectChangeSchema,
      data: projectSchema,
      // The first one is that another project has that slug.
      errors: ["NOT_FOUND", "CONFLICT", "EDIT_CONFLICT"],
    }),
  },
} satisfies ZodOpenApiPathsObject;
