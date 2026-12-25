import type { Prisma } from "../../generated/prisma/client.js";
import { createUsersRepository } from "./users.repository.js";
import { createUsersService } from "./users.service.js";

export const createUsersModule = ({ db }: { db: Prisma.TransactionClient }) => ({
  service: createUsersService(createUsersRepository(db)),
});

export { emailSchema, newUserSchema, type User, userSchema } from "./users.schemas.js";
export type { UsersService } from "./users.service.js";
