import { and } from "@prisma/orm-postgres/orm-client";
import { expect, test } from "vitest";
import { createMigratedDatabase } from "./database.js";

// Nothing else separates the files of a project from the ones of the others. If a mistake leaves the
// project undefined, the query cannot reach all of them.
test("a query fails if it filters by undefined, or if it would change every row", async () => {
  const { db } = await createMigratedDatabase();
  const { User } = db.orm.public;
  const user = { email: "ana@example.test", name: "Ana", passwordHash: "-" };
  await User.create({ ...user, role: "SUPER_ADMIN" });
  const missing = undefined as never;

  for (const query of [
    () => User.where({ id: missing, name: "Ana" }).first(),
    () => User.whereUnique({ id: missing }).first(),
    () => User.where((row) => and(row.id.eq(missing), row.name.eq("Ana"))).first(),
    () => User.where((row) => row.id.in([missing])).first(),
    () => User.where({ id: missing }).updateAndCount({ name: "Other" }),
    () => User.where({ id: missing }).deleteAndCount(),
  ]) {
    const result = (async () => await query())();
    await expect(result, String(query)).rejects.toMatchObject({ code: "ORM.ARGUMENT_INVALID" });
  }
  for (const query of [
    () => User.where({}).updateAndCount({ name: "Other" }),
    () => User.where({}).deleteAndCount(),
  ]) {
    const result = (async () => await query())();
    await expect(result, String(query)).rejects.toMatchObject({ code: "ORM.WHERE_MISSING" });
  }
  expect(await User.where({}).all()).toMatchObject([user]);
});
