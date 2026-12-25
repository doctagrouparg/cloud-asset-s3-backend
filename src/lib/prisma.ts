import { env } from "../config/env.js";
import { createClient } from "./create-client.js";

export const prisma = createClient(env.DATABASE_URL);
