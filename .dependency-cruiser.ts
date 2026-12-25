import type { IConfiguration, IForbiddenRuleType } from "dependency-cruiser";

// Which modules each one can use. What is not here is forbidden. It is the diagram of the
// documentation: to add something, the diagram changes first.
const uses = {
  "api-keys": ["projects"],
  assets: ["folders"],
  auth: ["users"],
  domains: ["projects"],
  folders: ["projects"],
  media: ["assets"],
  processing: ["assets", "profiles"],
  profiles: ["projects"],
  projects: [],
  uploads: ["assets", "profiles"],
  users: [],
  webhooks: ["projects"],
  // The sample.
  examples: [],
};

// Every module can use these, and they use none.
const common = ["audit", "settings", "usage"];

const anyModule = "^src/modules/";
const anyIndex = "^src/modules/[^/]+/index\\.ts$";
const filesOf = (...modules: string[]) => `^src/modules/(${modules.join("|")})/`;

const canOnlyUse = (module: string, others: string[]): IForbiddenRuleType => ({
  name: `what-${module}-can-use`,
  comment: `The modules that it can use: ${others.join(", ") || "none"}.`,
  severity: "error",
  from: { path: filesOf(module) },
  to: { path: anyModule, pathNot: filesOf(module, ...others) },
});

export default {
  forbidden: [
    ...Object.entries(uses).map(([module, others]) => canOnlyUse(module, [...others, ...common])),
    ...common.map((module) => canOnlyUse(module, [])),
    {
      name: "unknown-module",
      comment: "This module is not in the list of .dependency-cruiser.ts.",
      severity: "error",
      from: { path: anyModule, pathNot: filesOf(...Object.keys(uses), ...common) },
      to: { path: anyModule },
    },
    {
      name: "only-the-index",
      comment: "The other files of a module are internal. Import its index.ts.",
      severity: "error",
      from: { path: "^src/modules/([^/]+)/" },
      to: { path: anyModule, pathNot: ["^src/modules/$1/", anyIndex] },
    },
    {
      name: "only-the-index-from-outside",
      comment: "The other files of a module are internal. Import its index.ts.",
      severity: "error",
      from: { pathNot: anyModule },
      to: { path: anyModule, pathNot: anyIndex },
    },
    {
      // Otherwise, a module could get to any other one through src/shared/.
      name: "who-can-use-modules",
      comment: "Outside src/modules/, only src/app.ts and src/entrypoints/ can use a module.",
      severity: "error",
      from: { pathNot: [anyModule, "^src/app\\.ts$", "^src/entrypoints/"] },
      to: { path: anyModule },
    },
    {
      name: "no-cycles",
      comment: "Following its imports, a file gets back to itself.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    tsConfig: { fileName: "tsconfig.json" },
    // An import of only a type counts too.
    tsPreCompilationDeps: true,
    doNotFollow: { path: "node_modules" },
    exclude: { path: "^src/generated/" },
  },
} satisfies IConfiguration;
