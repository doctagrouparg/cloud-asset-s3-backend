import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import { describeRoute } from "../../shared/contract.js";
import { pageMetaSchema, pageQuery } from "../../shared/pages.js";
import { permissionSchema } from "../../shared/permissions.js";
import { emailSchema, passwordSchema, userSchema } from "../users/index.js";

export const credentialsSchema = z.object({
  email: emailSchema,
  // Its rules are only for a new one. Here it is right or it is not.
  password: z.string(),
});

export type Credentials = z.infer<typeof credentialsSchema>;

export const passwordChangeSchema = z
  .object({ currentPassword: z.string(), newPassword: passwordSchema })
  .refine((it) => it.currentPassword !== it.newPassword, {
    path: ["newPassword"],
    error: "La contraseña nueva tiene que ser distinta de la actual",
  });

export type PasswordChange = z.infer<typeof passwordChangeSchema>;

export const mfaSetupSchema = z.object({
  secret: z.string().meta({ description: "To write it by hand in the application of the codes" }),
  uri: z.string().meta({ description: "The same, for the QR code" }),
});

export const mfaConfirmationSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "El código tiene 6 números"),
});

export const recoveryCodesSchema = z.object({
  recoveryCodes: z.array(z.string()).meta({
    description:
      "To sign in without the application. Each one works once, and no other answer has them",
  }),
});

// Who is signed in, what they can do, and what their changes have to bring.
export const sessionSchema = z.object({
  user: userSchema,
  permissions: z.array(permissionSchema).meta({ description: "The ones of the role" }),
  csrfToken: z.string().meta({ description: "It goes in X-CSRF-Token, in every change" }),
});

export type SessionData = z.infer<typeof sessionSchema>;

export const idParamsSchema = z.object({ id: z.uuid() });
export const sessionsQuerySchema = z.object(pageQuery);

// To recognize each one, and close the ones that are not known. It never has the token or its hash.
export const openSessionSchema = z
  .object({
    id: z.uuid(),
    ip: z.string().nullable().meta({ description: "The one that it was opened from" }),
    userAgent: z.string().nullable().meta({ description: "As the browser wrote it" }),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().meta({ description: "It can be a minute late" }),
    current: z.boolean().meta({ description: "If it is the one that asks for the list" }),
  })
  .meta({ id: "OpenSession" });

export type OpenSession = z.infer<typeof openSessionSchema>;

const sessionsList = {
  query: sessionsQuerySchema,
  data: z.array(openSessionSchema),
  meta: pageMetaSchema,
};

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
      access: "session",
      data: sessionSchema,
    }),
  },
  "/auth/logout": {
    post: describeRoute({ summary: "Signs out", access: "session", change: true, data: z.null() }),
  },
  "/auth/password": {
    post: describeRoute({
      summary: "Changes the own password, and closes every session of that person",
      access: "session",
      change: true,
      body: passwordChangeSchema,
      data: z.null(),
      errors: ["RATE_LIMITED"],
    }),
  },
  "/auth/sessions": {
    get: describeRoute({
      summary: "Lists the own open sessions, from the newest to the oldest",
      access: "session",
      ...sessionsList,
    }),
  },
  "/auth/sessions/{id}": {
    delete: describeRoute({
      summary: "Closes one of the own sessions. If it is the one in use, it signs out",
      access: "session",
      change: true,
      params: idParamsSchema,
      data: z.null(),
      errors: ["NOT_FOUND"],
    }),
  },
  "/users/{id}/sessions": {
    get: describeRoute({
      summary: "Lists the open sessions of a user, from the newest to the oldest",
      access: "users:read",
      params: idParamsSchema,
      ...sessionsList,
      errors: ["NOT_FOUND"],
    }),
    delete: describeRoute({
      summary: "Closes every session of a user",
      access: "users:write",
      change: true,
      params: idParamsSchema,
      data: z.null(),
      errors: ["NOT_FOUND"],
    }),
  },
  "/auth/mfa/setup": {
    post: describeRoute({
      summary: "Starts to turn on the own second factor. It is not on until it is confirmed",
      access: "session",
      change: true,
      data: mfaSetupSchema,
      errors: ["CONFLICT"],
    }),
  },
  "/auth/mfa/confirm": {
    post: describeRoute({
      summary: "Turns on the own second factor, with a first code",
      access: "session",
      change: true,
      body: mfaConfirmationSchema,
      data: recoveryCodesSchema,
      errors: ["CONFLICT"],
    }),
  },
} satisfies ZodOpenApiPathsObject;
