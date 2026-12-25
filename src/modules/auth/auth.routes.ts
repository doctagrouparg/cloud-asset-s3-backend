import { Router } from "express";
import type { AuthController } from "./auth.controller.js";
import type { Csrf } from "./csrf.js";
import type { RequireSession } from "./require-session.js";

interface Needs {
  controller: AuthController;
  requireOrigin: Csrf["requireOrigin"];
  requireSession: RequireSession;
}

export const createAuthRouter = ({ controller, requireOrigin, requireSession }: Needs) => {
  const router = Router();

  router.post("/login", requireOrigin, controller.logIn);
  router.get("/session", requireSession, controller.getSession);
  router.post("/logout", requireSession, controller.logOut);

  return router;
};
