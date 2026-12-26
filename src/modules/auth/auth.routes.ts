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
  router.get("/session", allow("mfa-pending"), controller.getSession);
  router.post("/logout", allow("mfa-pending"), controller.logOut);
  router.post("/password", allow("session"), controller.changePassword);
  router.post("/mfa/setup", allow("mfa-pending"), controller.setUpMfa);
  router.post("/mfa/confirm", allow("mfa-pending"), controller.confirmMfa);
  router.post("/mfa/disable", allow("session"), controller.disableMfa);
  router.get("/sessions", allow("session"), controller.listOwnSessions);
  router.delete("/sessions/:id", allow("session"), controller.closeOwnSession);

  return router;
};

// They start with /users, but how a person signs in is of this module.
export const createUserAuthRouter = ({ allow, controller }: Omit<Needs, "requireOrigin">) => {
  const router = Router();

  router.get("/:id/sessions", allow("users:read"), controller.listSessionsOf);
  router.delete("/:id/sessions", allow("users:write"), controller.closeSessionsOf);
  router.delete("/:id/mfa", allow("users:write"), controller.resetMfaOf);

  return router;
};
