import postgres, { type PostgresTransactionContext } from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { Contract } from "../generated/prisma/contract.js";
import contractJson from "../generated/prisma/contract.json" with { type: "json" };
import { logger } from "../shared/logger.js";

const contract = contractFromJson<Contract>(contractJson);

// It connects with the first query.
export const createClient = (url: string) =>
  // To check that the database is up to date, the user of the programs would need to read the tables
  // of Prisma. The program "migrate" already did it, and the others start after it.
  postgres({ contract, url, log: logger, verifyContractSignature: false });

// What a repository receives: the whole client, or a transaction.
export type Db = Omit<PostgresTransactionContext<Contract>, "invalidated">;
