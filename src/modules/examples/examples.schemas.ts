import { z } from "zod";

// What comes in.
export const exampleParamsSchema = z.object({ id: z.uuid() });

// What goes out.
export const exampleSchema = z.object({ id: z.uuid(), name: z.string() });

export type Example = z.infer<typeof exampleSchema>;
