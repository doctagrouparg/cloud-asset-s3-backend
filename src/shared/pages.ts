import { z } from "zod";

// For the lists that do not grow without end, like the sessions of a person. The answer says how many
// there are, so that a screen can show the number of each page. The other ones use cursor.ts.

// What the client can send, together with the filters of the list.
export const pageQuery = {
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export type PageQuery = { [Name in keyof typeof pageQuery]: z.infer<(typeof pageQuery)[Name]> };

// What goes in "meta".
export const pageMetaSchema = z.object({
  total: z.int().meta({ description: "How many there are in all the pages" }),
  totalPages: z.int(),
});

// What to ask the database for.
export interface Range {
  offset: number;
  limit: number;
}

export const toRange = ({ page, pageSize }: PageQuery): Range => ({
  offset: (page - 1) * pageSize,
  limit: pageSize,
});

export const toPageMeta = (total: number, { pageSize }: PageQuery) => ({
  total,
  totalPages: Math.ceil(total / pageSize),
});
