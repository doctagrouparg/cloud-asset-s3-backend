import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { runUntilStopped } from "../shared/shutdown.js";
import { createStoppableServer } from "../shared/stoppable-server.js";

const { server, stop } = createStoppableServer(createApp());

server.listen(env.PORT, () => {
  console.info(`API listening on port ${env.PORT}`);
});
runUntilStopped(stop);
