import type { RequestHandler, Router } from "express";
import type { Permission } from "./permissions.js";

// Who can use a route: anybody, whoever signed in, or only who has that permission. "mfa-pending" is
// whoever signed in too, even if they still have to turn on the second factor that their role needs.
export type Access = "public" | "mfa-pending" | "session" | Permission;

export const isPermission = (access: Access): access is Permission =>
  access !== "public" && access !== "mfa-pending" && access !== "session";

// What goes first in each route, and says who can use it. The module auth makes it, and src/app.ts
// gives it to the others.
export type Allow = (access: Access) => RequestHandler;

const accessOf = new WeakMap<RequestHandler, Access>();

// It only writes it down. Who checks it is the handler.
export const declareAccess = (access: Access, handler: RequestHandler) => {
  accessOf.set(handler, access);
  return handler;
};

export const allowAnybody = declareAccess("public", (_request, _response, next) => next());

interface DeclaredRoute {
  method: string;
  path: string;
  // Missing if the route does not start by saying it.
  access: Access | undefined;
}

// The types of Express do not have this one yet.
type Mounts = { listRoutes: () => { path: string; router?: Router }[] };

// Every route of a router, and of the ones that are inside it.
export function routesOf(router: Router, address = ""): DeclaredRoute[] {
  const own = router.stack.flatMap(({ route }) => {
    const handlers = route?.stack ?? [];
    const paths = [route?.path ?? []].flat();
    // Without a method, it is for all of them.
    return [...new Set(handlers.map(({ method }) => method))].flatMap((method) => {
      const first = handlers.find((it) => !it.method || it.method === method);
      const access = first && accessOf.get(first.handle);
      return paths.map((path) => ({
        method: method?.toUpperCase() ?? "ALL",
        path: address + path,
        access,
      }));
    });
  });
  const mounted = (router as Router & Mounts).listRoutes().flatMap(({ path, router }) => {
    return router ? routesOf(router, address + (path === "/" ? "" : path)) : [];
  });
  return [...own, ...mounted];
}

// Without this, a route where somebody forgot it would be open to anybody.
export function checkAccess(router: Router) {
  const forgotten = routesOf(router).filter(({ access }) => !access);
  if (forgotten.length === 0) return;

  const names = forgotten.map(({ method, path }) => `${method} ${path}`).join(", ");
  throw new Error(`Say who can use these routes, with allow() before anything else: ${names}`);
}
