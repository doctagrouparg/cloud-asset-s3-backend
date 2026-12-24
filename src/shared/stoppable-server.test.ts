import { once } from "node:events";
import type { RequestListener, ServerResponse } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, onTestFinished, test, vi } from "vitest";
import { createStoppableServer } from "./stoppable-server.js";

async function startServer(app: RequestListener) {
  const { server, stop } = createStoppableServer(app);
  onTestFinished(() => {
    server.closeAllConnections();
  });
  server.listen(0);
  await once(server, "listening");

  // Opens a connection by hand, to send exactly this and to read when the test wants.
  const open = async (text: string, options = {}) => {
    const { port } = server.address() as AddressInfo;
    const connection = connect({ port, ...options });
    onTestFinished(() => {
      connection.destroy();
    });
    await once(connection, "connect");
    connection.write(text);
    return connection;
  };
  return { stop, open };
}

const get = (route: string) => `GET ${route} HTTP/1.1\r\nHost: localhost\r\n\r\n`;

test("closes a connection as soon as it gets its answer, without taking anything else from it", async () => {
  const received: [string | undefined, ServerResponse][] = [];
  const { stop, open } = await startServer(({ url }, response) => received.push([url, response]));
  const connection = await open(get("/first"));
  await vi.waitFor(() => expect(received).toHaveLength(1));

  const stopped = stop();
  connection.write(get("/second"));
  await sleep(100);
  received[0]?.[1].end("answer");

  const [answer] = await once(connection, "data");
  expect(String(answer)).toContain("answer");
  // Without help, Node.js leaves it open for 5 more seconds.
  await expect(Promise.race([stopped, sleep(1_000, "still open")])).resolves.toBeUndefined();
  expect(received.map(([url]) => url)).toEqual(["/first"]);
});

test("does not cut an answer that is still being sent", async () => {
  const size = 32 * 1024 * 1024;
  const { stop, open } = await startServer((_request, response) => {
    response.setHeader("Content-Length", size).end(Buffer.alloc(size));
  });
  const connection = await open(get("/"));
  await once(connection, "readable");

  const stopped = stop();
  await sleep(100);
  let received = 0;
  for await (const chunk of connection) received += chunk.length;

  expect(received).toBeGreaterThan(size);
  await stopped;
});

test("waits for the client to have the whole answer", async () => {
  const { stop, open } = await startServer((_request, response) => response.end("answer"));
  const connection = await open(get("/"), { allowHalfOpen: true });
  await once(connection, "data");

  let stopped = false;
  const end = stop().then(() => {
    stopped = true;
  });
  await once(connection, "end");
  await sleep(100);
  expect(stopped).toBe(false);

  connection.end();
  await end;
});

test("does not wait for the connections that have nothing in progress", async () => {
  const { stop, open } = await startServer((_request, response) => response.end("answer"));
  await open("", { allowHalfOpen: true });
  await open("GET / HTTP/1.1\r\nHo", { allowHalfOpen: true });
  await once(await open(get("/")), "data");

  await expect(Promise.race([stop(), sleep(1_000, "still open")])).resolves.toBeUndefined();
});
