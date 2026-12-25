import { PrismaPg } from "@prisma/adapter-pg";
import { env } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

// Some errors copy all the values of the query. This is the format in which the log hides them.
export const prisma = new PrismaClient({ adapter, errorFormat: "minimal" });
