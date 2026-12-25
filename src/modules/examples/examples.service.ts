import { NotFoundError } from "../../shared/errors/app-error.js";
import type { ExamplesRepository } from "./examples.repository.js";

// What the rules need. The clock, a queue, the storage or another module would go here too, so that
// the tests can replace them.
interface Needs {
  repository: ExamplesRepository;
}

// The rules of the business. It knows nothing about HTTP or the database.
export const createExamplesService = ({ repository }: Needs) => ({
  get: async (projectId: string, id: string) => {
    const example = await repository.find(projectId, id);
    // Also if it belongs to another project: the answer cannot say that it exists.
    if (!example) throw new NotFoundError("El ejemplo no existe");
    return example;
  },
});

export type ExamplesService = ReturnType<typeof createExamplesService>;
