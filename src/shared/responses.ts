import type { Response } from "express";

// Every correct answer has these two keys. JSON leaves out what is undefined, so `data` cannot be.
export const sendData = (
  response: Response,
  data: NonNullable<unknown> | null,
  meta: Record<string, unknown> = {},
) => response.json({ data, meta });
