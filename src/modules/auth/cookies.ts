import type { CookieOptions, Request, Response } from "express";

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

const createCookie = (name: string) => {
  const shape = new RegExp(`(?:^|;\\s*)${name}=([^;\\s]+)`);

  return {
    name,
    set: (response: Response, value: string, maxAge: number) =>
      response.cookie(name, value, { ...options, maxAge }),
    // With other options, the browser would not delete it.
    clear: (response: Response) => response.clearCookie(name, options),
    read: ({ headers }: Request) => headers.cookie?.match(shape)?.[1],
  };
};

// Both names end with "_session", which is how the log finds what to hide.
export const sessionCookie = createCookie("__Host-cloud_asset_s3_session");
// The one of whoever wrote the password and still has to write the code. It does not open anything.
export const mfaStepCookie = createCookie("__Host-cloud_asset_s3_mfa_session");
