import { z } from "zod";
import type { ZodOpenApiOperationObject } from "zod-openapi";
import { type Access, isPermission } from "./access.js";
import { type ErrorCode, statusOf } from "./errors/app-error.js";

// The body of every error, as the error handler writes it.
const errorSchema = z
  .object({
    error: z.object({
      code: z.string().meta({ description: "What a program looks at. It never changes" }),
      message: z.string().meta({ description: "For people, in Spanish. It can change" }),
      requestId: z.string(),
      details: z
        .array(z.object({ field: z.string(), message: z.string() }))
        .optional()
        .meta({ description: "What is not valid. Only VALIDATION_ERROR has it" }),
    }),
  })
  .meta({ id: "Error" });

interface Route {
  // What it does, in one sentence.
  summary: string;
  // The same one that the route says with allow().
  access: Access;
  // If it is not a GET. With a session, a change also needs the CSRF token.
  change?: boolean;
  // What the client sends.
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  // What goes in "data" and in "meta".
  data: z.ZodType;
  meta?: z.ZodType;
  status?: 200 | 201 | 202;
  // Only its own ones. The ones that come from the rest are added here.
  errors?: ErrorCode[];
}

const json = (schema: z.ZodType) => ({ content: { "application/json": { schema } } });

// The names are the ones of "securitySchemes", in scripts/openapi.ts. Next to the one of the session
// goes the permission, if it asks for one.
const securityOf = ({ access, change }: Route) => {
  if (access === "public") return [];
  return [{ session: isPermission(access) ? [access] : [], ...(change && { csrf: [] }) }];
};

// Says what a route receives and what it answers. openapi.json is written with it.
export const describeRoute = ({ status = 200, ...route }: Route): ZodOpenApiOperationObject => {
  const { summary, access, change, params, query, body, data, meta = z.object({}) } = route;

  const codes = new Set<ErrorCode>(route.errors);
  if (params || query || body) codes.add("VALIDATION_ERROR");
  if (access !== "public") codes.add("UNAUTHORIZED");
  if (isPermission(access) || (access !== "public" && change)) codes.add("FORBIDDEN");
  if (access !== "public" && access !== "mfa-pending") codes.add("MFA_SETUP_REQUIRED");
  codes.add("INTERNAL_ERROR");
  // Several codes can have the same status.
  const errors = Array.from(
    Map.groupBy(codes, (code) => statusOf[code]),
    ([key, sameStatus]) => [key, { description: sameStatus.join(", "), ...json(errorSchema) }],
  );

  return {
    summary,
    security: securityOf(route),
    ...((params || query) && {
      requestParams: { ...(params && { path: params }), ...(query && { query }) },
    }),
    ...(body && { requestBody: { required: true, ...json(body) } }),
    responses: {
      [status]: { description: "Done", ...json(z.object({ data, meta })) },
      ...Object.fromEntries(errors),
    },
  };
};
