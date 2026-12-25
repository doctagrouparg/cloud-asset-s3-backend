import { dictionary } from "@zxcvbn-ts/language-common";
import { z } from "zod";
import { Role } from "../../generated/prisma/enums.js";

const commonPasswords = new Set(dictionary["passwords-common"]);

export const passwordSchema = z
  .string()
  .min(12, "La contraseña tiene que tener 12 caracteres como mínimo")
  .refine((password) => !commonPasswords.has(password.toLowerCase()), {
    error: "La contraseña es una de las más comunes: elegí otra",
  });

export const emailSchema = z.email("El correo no es válido").toLowerCase();

export const newUserSchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(1, "Falta el nombre"),
  password: passwordSchema,
});

export type NewUser = z.infer<typeof newUserSchema>;

// What the rest of the code, and the client, can know about a user.
export const userSchema = z
  .object({
    id: z.uuid(),
    email: z.email(),
    name: z.string(),
    role: z.enum(Role),
  })
  // Its name in the contract.
  .meta({ id: "User" });

export type User = z.infer<typeof userSchema>;
