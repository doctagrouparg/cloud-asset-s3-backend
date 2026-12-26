import { createHmac, timingSafeEqual } from "node:crypto";

// Only whoever has the secret can make it, so it says that the API wrote that text.
export const sign = (secret: string, text: string) =>
  createHmac("sha256", secret).update(text).digest("base64url");

// It always takes the same time, so nobody can find out how much of it is right.
export const isSame = (one: string, other: string) => {
  const [first, second] = [Buffer.from(one), Buffer.from(other)];
  return first.length === second.length && timingSafeEqual(first, second);
};
