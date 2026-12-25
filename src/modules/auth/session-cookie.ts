import type { CookieOptions, Request, Response } from "express";

const name = "__Host-cloud_asset_s3_session";

const options = {
  // The code of a page cannot read it.
  httpOnly: true,
  secure: true,
  // It does not go with a change that another site asks for.
  sameSite: "lax",
  // Because of __Host- in its name, the browser rejects it without this, without "secure" or with a
  // domain. So no other address gets it, not even another one of the same domain.
  path: "/",
} satisfies CookieOptions;

export const setSessionCookie = (response: Response, token: string, maxAge: number) =>
  response.cookie(name, token, { ...options, maxAge });

// With other options, the browser would not delete it.
export const clearSessionCookie = (response: Response) => response.clearCookie(name, options);

const shape = new RegExp(`(?:^|;\\s*)${name}=([^;\\s]+)`);

export const readSessionCookie = ({ headers }: Request) => headers.cookie?.match(shape)?.[1];
