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
  router.get("/session", allow("session"), controller.getSession);
  router.post("/logout", allow("session"), controller.logOut);
  router.post("/password", allow("session"), controller.changePassword);
  router.post("/mfa/setup", allow("session"), controller.setUpMfa);
  router.post("/mfa/confirm", allow("session"), controller.confirmMfa);

  return router;
};
