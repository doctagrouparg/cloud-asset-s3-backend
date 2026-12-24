import { execFileSync } from "node:child_process";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    database: { ownerUrl: string; appUrl: string };
  }
}

const compose = (...args: string[]) => {
  const project = ["--project-name", `cloud-asset-s3-test-${process.pid}`];
  const files = ["--file", "compose.yaml", "--file", "tests/compose.yaml"];
  // compose.yaml asks for the port of the API, which does not start here.
  const env = { ...process.env, PORT: "0" };
  const command = ["compose", ...project, ...files, ...args];
  return execFileSync("docker", command, { env, encoding: "utf8", stdio: "pipe" }).trim();
};

// Gives a real PostgreSQL to the tests, with its two users. Inside the containers, it is the one
// that is already running. Outside, it starts another one with Docker, and deletes it at the end.
export default function setup({ provide }: TestProject) {
  const { DATABASE_OWNER_URL, DATABASE_URL } = process.env;

  if (DATABASE_OWNER_URL && DATABASE_URL) {
    provide("database", { ownerUrl: DATABASE_OWNER_URL, appUrl: DATABASE_URL });
    return;
  }

  // Vitest has its own way to do this, but it skips it when someone presses Ctrl+C.
  process.once("exit", () => compose("down", "--volumes"));

  compose("up", "--wait", "postgres");
  const address = compose("port", "postgres", "5432");
  provide("database", {
    ownerUrl: `postgresql://owner:local@${address}/cloud_asset_s3`,
    appUrl: `postgresql://app:local@${address}/cloud_asset_s3`,
  });
}
