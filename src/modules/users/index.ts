import { prisma } from "../../lib/prisma.js";
import { createUsersRepository } from "./users.repository.js";
import { createUsersService } from "./users.service.js";

export { newUserSchema } from "./users.schemas.js";

export const users = createUsersService(createUsersRepository(prisma));
