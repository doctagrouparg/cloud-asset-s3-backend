import { Router } from "express";
import { createApp } from "../../src/app.js";
import { sendData } from "../../src/shared/responses.js";
import { logStrayOutput } from "../../src/shared/stray-output.js";

// The API, with a route where somebody forgot to say who can use it. The first argument is the name
// of the program, like in src/main.ts.
const folders = Router().get("/:id", (_request, response) => sendData(response, "Private"));

logStrayOutput();
createApp(Router().use("/folders", folders)).listen(0);
