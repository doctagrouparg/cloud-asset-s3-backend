import { expect, test } from "vitest";
import { createExamplesService } from "./examples.service.js";

const example = { id: "1", name: "The first one" };
// Instead of the database. It only has that one, and it belongs to the project "north".
const service = createExamplesService({
  repository: {
    find: async (projectId, id) => (projectId === "north" && id === example.id ? example : null),
  },
});

test("finds the one with that ID", async () => {
  expect(await service.get("north", "1")).toEqual(example);
});

test("does not find the one of another project", async () => {
  await expect(service.get("south", "1")).rejects.toThrow("El ejemplo no existe");
});
