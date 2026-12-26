import { type Permission, permissionSchema } from "../../shared/permissions.js";

export const roles = ["SUPER_ADMIN", "ADMIN", "VIEWER"] as const;

export type Role = (typeof roles)[number];

const viewer: Permission[] = [
  "projects:read",
  "assets:read",
  "folders:read",
  "profiles:read",
  "jobs:read",
  "domains:read",
  "usage:read",
];

// It is written whole, and not as what a SUPER_ADMIN has and this one does not. That way, a new
// permission only reaches it if somebody decides so.
const admin: Permission[] = [
  ...viewer,
  "uploads:write",
  "assets:write",
  "assets:publish",
  "assets:purge",
  "folders:write",
  "media:sign",
  "jobs:write",
  "projects:write",
  "profiles:write",
  "domains:write",
  "webhooks:read",
  "webhooks:write",
  "api-keys:read",
  "api-keys:write",
  "audit:read",
];

// What each role can do, in every project.
export const permissionsOf: Record<Role, readonly Permission[]> = {
  SUPER_ADMIN: permissionSchema.options,
  ADMIN: admin,
  VIEWER: viewer,
};

// Who can only sign in with a second factor: whoever can change something. That way, a password that
// was stolen is not enough to do it.
export const needsMfa: Record<Role, boolean> = {
  SUPER_ADMIN: true,
  ADMIN: true,
  VIEWER: false,
};
