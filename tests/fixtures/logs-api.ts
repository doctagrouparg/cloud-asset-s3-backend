import type { AddressInfo } from "node:net";
import { Router } from "express";
import { createApp } from "../../src/app.js";
import { createQueue } from "../../src/lib/queues.js";
import { allowAnybody } from "../../src/shared/access.js";
import { addIds, logger } from "../../src/shared/logger.js";
import { sendData } from "../../src/shared/responses.js";
import { runUntilStopped } from "../../src/shared/shutdown.js";
import { createStoppableServer } from "../../src/shared/stoppable-server.js";
import { logStrayOutput } from "../../src/shared/stray-output.js";

// The API, with routes that are only for the tests of the logs. The first argument is the name of
// the program, like in src/main.ts.
const [, , , queueName = ""] = process.argv;
const queue = createQueue<"assetId">(queueName);

const routes = Router();
routes.post("/jobs", allowAnybody, async (request, response) => {
  await queue.add(request.body.name, { assetId: "asset-1" });
  sendData(response, null);
});
routes.get("/projects/:projectId", allowAnybody, (request, response) => {
  addIds({ projectId: String(request.params.projectId) });
  logger.info("Found");
  sendData(response, null);
});
routes.post(["/failures", "/uploads/:permission"], allowAnybody, async ({ url, headers, body }) => {
  const message = `Cannot save it: ${url} ${headers.authorization} ${headers.cookie}`;
  throw Object.assign(new Error(message), { request: { url, headers, body } });
});
routes.get("/never", allowAnybody, () => {});
routes.get("/crash", allowAnybody, () => {
  setTimeout(() => {
    throw new Error("Nobody catches this one");
  });
});
routes.get("/console", allowAnybody, (_request, response) => {
  console.log("Printed by a library", { password: "not-real" });
  console.error(new Error("Printed by Express"));
  process.emitWarning("Printed by Node.js");
  sendData(response, null);
});

logStrayOutput();
const { server, stop } = createStoppableServer(createApp(routes));
server.listen(0, () => {
  logger.info(`API listening on port ${(server.address() as AddressInfo).port}`);
});
runUntilStopped(stop);
