import type { PrismaClient } from "../../generated/prisma/client.js";
import { createUsersRepository } from "./users.repository.js";
import { createUsersService } from "./users.service.js";

export const createUsersModule = ({ db }: { db: PrismaClient }) => ({
  service: createUsersService(createUsersRepository(db)),
});

export { newUserSchema } from "./users.schemas.js";
