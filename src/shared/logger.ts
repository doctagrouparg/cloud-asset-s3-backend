import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { pino } from "pino";
import { hideSecrets } from "./hide-secrets.js";

// What a line is about: always a request, and also a project, an asset or a job if there is one.
type Ids = { requestId: string } & { [name in `${string}Id`]?: string };

// What does not come from a request or a job has the ID of this run of the program.
const ids = new AsyncLocalStorage<Ids>({ defaultValue: { requestId: randomUUID() } });

export const currentIds = () => ids.getStore() as Ids;

// Everything that "run" logs has these identifiers, also what it does later.
export const withIds = <Result>(values: Ids, run: () => Result) => ids.run(values, run);

// For the ones that are only known halfway, like the project of a request.
export const addIds = (values: Partial<Ids>) => Object.assign(currentIds(), values);

// src/main.ts takes the name of the program from the same place.
export const [, , service = "unknown"] = process.argv;
// biome-ignore lint/style/noProcessEnv: read-env.ts uses the logger, so the logger cannot use it.
const version = process.env.APP_VERSION || "unknown";

export const logger = pino({
  base: { service, version },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (level) => ({ level }) },
  // It has to be a copy: pino adds to it what the line says.
  mixin: () => ({ ...currentIds() }),
  hooks: { streamWrite: hideSecrets },
});
