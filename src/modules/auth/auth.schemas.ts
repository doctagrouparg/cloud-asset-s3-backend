import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import { describeRoute } from "../../shared/contract.js";
import { emailSchema, userSchema } from "../users/index.js";

export const credentialsSchema = z.object({
  email: emailSchema,
  // Its rules are only for a new one. Here it is right or it is not.
  password: z.string(),
});

export type Credentials = z.infer<typeof credentialsSchema>;

// Who is signed in, and what their changes have to bring.
export const sessionSchema = z.object({
  user: userSchema,
  csrfToken: z.string().meta({ description: "It goes in X-CSRF-Token, in every change" }),
});

export type SessionData = z.infer<typeof sessionSchema>;

// What the contract says of each route.
export const authPaths = {
  "/auth/login": {
    post: describeRoute({
      summary: "Signs in, and leaves the session in a cookie",
      access: "public",
      body: credentialsSchema,
      data: sessionSchema,
      errors: ["UNAUTHORIZED", "FORBIDDEN", "RATE_LIMITED"],
    }),
  },
  "/auth/session": {
    get: describeRoute({
      summary: "Says who is signed in",
      access: "read",
      data: sessionSchema,
    }),
  },
  "/auth/logout": {
    post: describeRoute({ summary: "Signs out", access: "change", data: z.null() }),
  },
} satisfies ZodOpenApiPathsObject;
