import type { Actor } from "../audit/index.js";
import type { User } from "../users/index.js";

// Who is signed in, as allow() leaves it.
export interface Who {
  user: User;
  actor: Actor;
  // If their second factor is on.
  hasMfa: boolean;
}

// Who the audit log says that it was.
export const actorOf = ({ id, email }: { id: string; email: string }, ip?: string): Actor => ({
  type: "USER",
  id,
  name: email,
  ip,
});
