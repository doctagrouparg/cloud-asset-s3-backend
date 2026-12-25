import { dictionary } from "@zxcvbn-ts/language-common";
import { z } from "zod";

const commonPasswords = new Set(dictionary["passwords-common"]);

export const passwordSchema = z
  .string()
  .min(12, "La contraseña tiene que tener 12 caracteres como mínimo")
  .refine((password) => !commonPasswords.has(password.toLowerCase()), {
    error: "La contraseña es una de las más comunes: elegí otra",
  });

export const newUserSchema = z.object({
  email: z.email("El correo no es válido").toLowerCase(),
  name: z.string().trim().min(1, "Falta el nombre"),
  password: passwordSchema,
});

export type NewUser = z.infer<typeof newUserSchema>;
