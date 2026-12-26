import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import { describeRoute } from "../../shared/contract.js";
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
