import { Router } from "express";
import type { Allow } from "../../shared/access.js";
import type { AuthController } from "./auth.controller.js";
import type { Csrf } from "./csrf.js";

interface Needs {
  allow: Allow;
  controller: AuthController;
  requireOrigin: Csrf["requireOrigin"];
}

export const createAuthRouter = ({ allow, controller, requireOrigin }: Needs) => {
  const router = Router();

  router.post("/login", allow("public"), requireOrigin, controller.logIn);
  router.post("/mfa/verify", allow("public"), requireOrigin, controller.verifyMfa);
  router.get("/session", allow("session"), controller.getSession);
  router.post("/logout", allow("session"), controller.logOut);
  router.post("/password", allow("session"), controller.changePassword);
  router.post("/mfa/setup", allow("session"), controller.setUpMfa);
  router.post("/mfa/confirm", allow("session"), controller.confirmMfa);
  router.get("/sessions", allow("session"), controller.listOwnSessions);
  router.delete("/sessions/:id", allow("session"), controller.closeOwnSession);

  return router;
};

// They start with /users, but the sessions are of this module.
export const createUserSessionsRouter = ({ allow, controller }: Omit<Needs, "requireOrigin">) => {
  const router = Router();

  router.get("/:id/sessions", allow("users:read"), controller.listSessionsOf);
  router.delete("/:id/sessions", allow("users:write"), controller.closeSessionsOf);

  return router;
};
