import { Router } from "express";
import type { AuthController } from "./auth.controller.js";
import type { RequireSession } from "./require-session.js";

export const createAuthRouter = (controller: AuthController, requireSession: RequireSession) => {
  const router = Router();

  router.post("/login", controller.logIn);
  router.get("/session", requireSession, controller.getSession);
  router.post("/logout", requireSession, controller.logOut);

  return router;
};
