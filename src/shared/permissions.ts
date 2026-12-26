import { z } from "zod";

// Everything that can be allowed. A role has some of these, and an API key has the ones that were
// chosen when it was created, so a route asks for the same one to both.
export const permissionSchema = z
  .enum([
    "uploads:write",
    "assets:read",
    "assets:write",
    "assets:publish",
    "assets:purge",
    "folders:read",
    "folders:write",
    "media:sign",
    "profiles:read",
    "profiles:write",
    "jobs:read",
    "jobs:write",
    "domains:read",
    "domains:write",
    "webhooks:read",
    "webhooks:write",
    "usage:read",
    "audit:read",
    "api-keys:read",
    "api-keys:write",
    // The keys that work in every project. Whoever changes one also needs "api-keys:write".
    "platform-keys:write",
    "projects:read",
    "projects:write",
    "users:read",
    "users:write",
    "settings:read",
    "settings:write",
  ])
  // Its name in the contract.
  .meta({ id: "Permission" });

export type Permission = z.infer<typeof permissionSchema>;
