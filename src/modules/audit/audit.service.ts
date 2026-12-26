import { currentIds, service as program } from "../../shared/logger.js";
import type { AuditRepository } from "./audit.repository.js";

// Who does it. The name is the email of the user, or the name and the prefix of the key.
export interface Actor {
  type: "USER" | "API_KEY" | "SYSTEM";
  // Without it, somebody who is not registered.
  id?: string | undefined;
  name?: string | undefined;
  ip?: string | undefined;
}

// What nobody asked for by the API: a scheduled task, a job or a command.
export const system: Actor = { type: "SYSTEM", name: program };

// What can be recorded: each module adds its own. The first part says what resourceId is.
export type Action =
  | "user.created"
  | "user.logged_in"
  | "user.login_failed"
  | "user.logged_out"
  | "user.password_changed"
  | "user.password_change_failed";

type Value = string | number | boolean | null | Value[];

interface Entry {
  actor: Actor;
  action: Action;
  resourceId: string | undefined;
  // Null if it is not about a project. If it is and it is missing, that project does not see it.
  projectId: string | null;
  // Of each field that changed, what it had and what it has.
  changes?: Record<string, { from?: Value; to?: Value }>;
}

// None of these can be in a record, not even its hash. That a password changed is in the action.
const secret = /pass|hash|token|secret|cookie|recovery|apikey/i;

export const createAuditService = (repository: AuditRepository) => ({
  async record({ actor, changes, ...entry }: Entry) {
    const found = Object.keys(changes ?? {}).find((field) => secret.test(field));
    if (found) throw new Error(`The audit log cannot have what "${found}" had or has`);

    await repository.create({
      ...entry,
      actorType: actor.type,
      actorId: actor.id,
      actorName: actor.name,
      ip: actor.ip,
      changes,
      requestId: currentIds().requestId,
    });
  },
});

export type AuditService = ReturnType<typeof createAuditService>;
