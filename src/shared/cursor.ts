import { z } from "zod";

// For the lists that grow without end, from the newest to the oldest. Each answer brings a cursor, and
// with it the next page starts where that one ended, even if there are new rows by then.

// The last row of a page. Two of them can have the same date, so it also needs the ID.
export interface Position {
  createdAt: Date;
  id: string;
}

const positionSchema = z.object({
  createdAt: z.iso.datetime().transform((date) => new Date(date)),
  id: z.uuid(),
});

// Nobody has to read it, so that what is inside can change.
const toCursor = ({ createdAt, id }: Position) =>
  Buffer.from(`${createdAt.toISOString()} ${id}`).toString("base64url");

const cursorSchema = z.string().transform((cursor, context): Position => {
  const [createdAt, id] = Buffer.from(cursor, "base64url").toString().split(" ");
  const { data } = positionSchema.safeParse({ createdAt, id });
  if (data) return data;
  context.addIssue("El cursor no es válido");
  return z.NEVER;
});

// What the client can send, together with the filters of the list.
export const cursorQuery = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: cursorSchema.optional().meta({ description: "The nextCursor of the previous page" }),
};

// What goes in "meta".
export const cursorMetaSchema = z.object({
  nextCursor: z.string().optional().meta({ description: "The last page does not have it" }),
});

// It needs one row more than the limit, which only says that there is another page.
export const toPage = <Row extends Position>(rows: Row[], limit: number) => {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: last && rows.length > limit ? toCursor(last) : undefined };
};
