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

// What changes how the person signs in asks for it again.
export const ownPasswordSchema = z.object({ currentPassword: z.string() });

export const mfaSetupSchema = z.object({
  secret: z.string().meta({ description: "To write it by hand in the application of the codes" }),
  uri: z.string().meta({ description: "The same, for the QR code" }),
});

// The applications show the codes in groups, and people write them like that.
const codeSchema = (shape: RegExp, error: string) =>
  z
    .string()
    .transform((code) => code.replace(/[\s-]/g, "").toUpperCase())
    .pipe(z.string().regex(shape, error));

export const mfaConfirmationSchema = z.object({
  code: codeSchema(/^\d{6}$/, "El código tiene 6 números").meta({
    description: "The one that the application shows. Spaces do not matter",
  }),
});

export const mfaVerificationSchema = z.object({
  code: codeSchema(
    /^(\d{6}|[A-Z2-7]{16})$/,
    "El código tiene 6 números, o 16 letras y números si es de recuperación",
  ).meta({
    description:
      "The one that the application shows, or a recovery one. Spaces and dashes do not matter",
  }),
});

export const mfaDisablingSchema = ownPasswordSchema.extend(mfaVerificationSchema.shape);

export type MfaDisabling = z.infer<typeof mfaDisablingSchema>;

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
  mfa: z
    .object({
      enabled: z.boolean(),
      required: z.boolean().meta({ description: "If the role needs it" }),
    })
    .meta({
      description:
        "The second factor. If it is required and not enabled, the person can only turn it on or sign out",
    }),
  csrfToken: z.string().meta({ description: "It goes in X-CSRF-Token, in every change" }),
});

export type SessionData = z.infer<typeof sessionSchema>;

// The password was right, and there is no session yet.
export const mfaRequiredSchema = z.object({
  mfaRequired: z.literal(true).meta({ description: "The code goes to /auth/mfa/verify" }),
});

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
      summary:
        "Signs in, and leaves the session in a cookie. With a second factor, asks for its code",
      access: "public",
      body: credentialsSchema,
      data: z.union([sessionSchema, mfaRequiredSchema]),
      errors: ["UNAUTHORIZED", "FORBIDDEN", "RATE_LIMITED"],
    }),
  },
  "/auth/mfa/verify": {
    post: describeRoute({
      summary: "Ends signing in with the code, in the 5 minutes after the password",
      access: "public",
      body: mfaVerificationSchema,
      data: sessionSchema,
      // The first one is to start again, and the second one to write another code.
      errors: ["UNAUTHORIZED", "INVALID_CODE", "FORBIDDEN", "RATE_LIMITED"],
    }),
  },
  "/auth/session": {
    get: describeRoute({
      summary: "Says who is signed in",
      access: "mfa-pending",
      data: sessionSchema,
    }),
  },
  "/auth/logout": {
    post: describeRoute({
      summary: "Signs out",
      access: "mfa-pending",
      change: true,
      data: z.null(),
    }),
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
      access: "mfa-pending",
      change: true,
      body: ownPasswordSchema,
      data: mfaSetupSchema,
      errors: ["CONFLICT", "RATE_LIMITED"],
    }),
  },
  "/auth/mfa/confirm": {
    post: describeRoute({
      summary: "Turns on the own second factor, with a first code",
      access: "mfa-pending",
      change: true,
      body: mfaConfirmationSchema,
      data: recoveryCodesSchema,
      errors: ["CONFLICT"],
    }),
  },
  "/auth/mfa/disable": {
    post: describeRoute({
      summary: "Turns off the own second factor, if the role does not need it",
      access: "session",
      change: true,
      body: mfaDisablingSchema,
      data: z.null(),
      errors: ["CONFLICT", "RATE_LIMITED"],
    }),
  },
  "/users/{id}/mfa": {
    delete: describeRoute({
      summary: "Turns off the second factor of another person, and closes their sessions",
      access: "users:write",
      change: true,
      params: idParamsSchema,
      data: z.null(),
      errors: ["NOT_FOUND", "CONFLICT"],
    }),
  },
} satisfies ZodOpenApiPathsObject;
