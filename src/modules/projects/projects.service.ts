import { describeBytes, GB } from "../../shared/bytes.js";
import {
  EditConflictError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors/app-error.js";
import { type PageQuery, toPageMeta, toRange } from "../../shared/pages.js";
import type { Actor, AuditService } from "../audit/index.js";
import type { Editable, ProjectRow, ProjectsRepository } from "./projects.repository.js";
import type { Limits, NewProject, Project, ProjectChange } from "./projects.schemas.js";

interface Modules {
  repository: ProjectsRepository;
  audit: AuditService;
}

interface Needs {
  repository: ProjectsRepository;
  // The most that a project can ask for.
  platformLimits: Limits;
  // Runs it with the two of one transaction: everything changes, or nothing.
  inTransaction: <Result>(run: (modules: Modules) => Promise<Result>) => Promise<Result>;
}

// The ones of a new project.
const quotas = { quotaStorageBytes: 10 * GB, quotaAssets: 10_000, quotaVideoMinutes: 60 };

const limitNames = ["imageMaxBytes", "videoMaxBytes", "videoMaxSeconds"] as const;
const editable = ["name", "slug", ...limitNames] as const;

const describeLimit = (name: keyof Limits, limit: number) =>
  name === "videoMaxSeconds" ? `${limit} segundos` : describeBytes(limit);

export const createProjectsService = ({ repository, platformLimits, inTransaction }: Needs) => {
  const checkLimits = (limits: Partial<Limits> = {}) => {
    const tooHigh = limitNames.filter((name) => (limits[name] ?? 0) > platformLimits[name]);
    if (tooHigh.length === 0) return;

    throw new ValidationError(
      tooHigh.map((name) => ({
        field: `limits.${name}`,
        message: `El máximo de la plataforma es ${describeLimit(name, platformLimits[name])}`,
      })),
    );
  };

  const toProject = (row: ProjectRow): Project => {
    // The platform could have lowered its own after the project had these.
    const limitOf = (name: keyof Limits) => Math.min(row[name], platformLimits[name]);
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      enabled: row.enabled,
      limits: {
        imageMaxBytes: limitOf("imageMaxBytes"),
        videoMaxBytes: limitOf("videoMaxBytes"),
        videoMaxSeconds: limitOf("videoMaxSeconds"),
      },
      quotas: {
        storageBytes: row.quotaStorageBytes,
        assets: row.quotaAssets,
        videoMinutes: row.quotaVideoMinutes,
      },
      browserUploadEnabled: row.browserUploadEnabled,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  };

  return {
    async list(page: PageQuery) {
      const [rows, total] = await Promise.all([repository.list(toRange(page)), repository.count()]);
      return { projects: rows.map(toProject), meta: toPageMeta(total, page) };
    },

    async get(id: string) {
      const row = await repository.find(id);
      if (!row) throw new NotFoundError("El proyecto no existe");
      return toProject(row);
    },

    async create({ limits, ...names }: NewProject, actor: Actor) {
      checkLimits(limits);
      const data = { ...names, ...platformLimits, ...limits, ...quotas };

      return inTransaction(async ({ repository, audit }) => {
        const row = await repository.create(data);
        await audit.record({
          actor,
          action: "project.created",
          resourceId: row.id,
          projectId: row.id,
          changes: Object.fromEntries(Object.entries(data).map(([name, to]) => [name, { to }])),
        });
        return toProject(row);
      });
    },

    async update(id: string, { updatedAt, limits, ...names }: ProjectChange, actor: Actor) {
      checkLimits(limits);
      const values: Partial<Editable> = { ...names, ...limits };

      return inTransaction(async ({ repository, audit }) => {
        const before = await repository.find(id);
        if (!before) throw new NotFoundError("El proyecto no existe");
        if (before.updatedAt.getTime() !== updatedAt.getTime()) throw new EditConflictError();

        const changed = editable.filter(
          (name) => values[name] !== undefined && values[name] !== before[name],
        );
        // Sending the same again is not a change, and leaves no record.
        if (changed.length === 0) return toProject(before);

        // Always a later one, also in the same millisecond or with a clock that is behind. If not,
        // whoever saw it before this change could still change it.
        const time = Math.max(Date.now(), before.updatedAt.getTime() + 1);
        const row = await repository.update(before, {
          ...Object.fromEntries(changed.map((name) => [name, values[name]])),
          updatedAt: new Date(time),
        });
        if (!row) throw new EditConflictError();

        await audit.record({
          actor,
          action: "project.updated",
          resourceId: id,
          projectId: id,
          changes: Object.fromEntries(
            changed.map((name) => [name, { from: before[name], to: row[name] }]),
          ),
        });
        return toProject(row);
      });
    },
  };
};

export type ProjectsService = ReturnType<typeof createProjectsService>;
