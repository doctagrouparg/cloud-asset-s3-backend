import { createApp } from "../app.js";
import { env } from "../config/env.js";

createApp().listen(env.PORT, (error) => {
  // Express 5 passes the error here instead of throwing it: for example, when the port is in use.
  if (error) throw error;

  console.info(`API listening on port ${env.PORT}`);
});
