import { execFileSync } from "node:child_process";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    database: { ownerUrl: string; appUrl: string };
    redisUrl: string;
    // These two are only outside the containers: a Redis that can lose jobs, and the network where
    // a container finds postgres and redis by their names.
    lossyRedisUrl?: string;
    network?: string;
  }
}

const project = `cloud-asset-s3-test-${process.pid}`;

const compose = (...args: string[]) => {
  const files = ["--file", "compose.yaml", "--file", "tests/compose.yaml"];
  // compose.yaml asks for the ports of the API and of the dashboard, which do not start here.
  const env = { ...process.env, PORT: "0", DASHBOARD_PORT: "0" };
  const command = ["compose", "--project-name", project, ...files, ...args];
  return execFileSync("docker", command, { env, encoding: "utf8", stdio: "pipe" }).trim();
};

// Gives the tests a real PostgreSQL, with its two users, and a real Redis. Inside the containers,
// they are the ones that are already running. Outside, it starts others with Docker, and deletes
// them at the end.
export default function setup({ provide }: TestProject) {
  const { DATABASE_OWNER_URL, DATABASE_URL, REDIS_URL } = process.env;

  if (DATABASE_OWNER_URL && DATABASE_URL && REDIS_URL) {
    provide("database", { ownerUrl: DATABASE_OWNER_URL, appUrl: DATABASE_URL });
    provide("redisUrl", REDIS_URL);
    return;
  }

  // Vitest has its own way to do this, but it skips it when someone presses Ctrl+C.
  process.once("exit", () => compose("down", "--volumes"));

  compose("up", "--wait", "postgres", "redis", "lossy-redis");
  const address = compose("port", "postgres", "5432");
  provide("database", {
    ownerUrl: `postgresql://owner:local@${address}/cloud_asset_s3`,
    appUrl: `postgresql://app:local@${address}/cloud_asset_s3`,
  });
  provide("redisUrl", `redis://${compose("port", "redis", "6379")}`);
  provide("lossyRedisUrl", `redis://${compose("port", "lossy-redis", "6379")}`);
  provide("network", `${project}_default`);
}
