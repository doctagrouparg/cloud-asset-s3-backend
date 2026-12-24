import { createServer, type RequestListener, type ServerResponse } from "node:http";
import { Server as NetServer, type Socket } from "node:net";

// An HTTP server that can stop without cutting any answer. In Node.js 26, server.close() cuts the
// ones that are still being sent, and the connections that were busy stay open and can send more
// requests. Both are corrected for Node.js 27:
// https://github.com/nodejs/node/issues/67910 and https://github.com/nodejs/node/pull/66000
export const createStoppableServer = (app: RequestListener) => {
  const connections = new Set<Socket>();
  const inProgress = new Set<ServerResponse>();
  let stopping = false;

  const server = createServer((request, response) => {
    // A client can send another request while it waits for an answer.
    if (stopping) return;

    inProgress.add(response);
    response.on("close", () => {
      inProgress.delete(response);
      if (stopping) closeIdleConnections();
    });
    app(request, response);
  });

  server.on("connection", (connection) => {
    connections.add(connection);
    connection.on("close", () => connections.delete(connection));
  });

  const closeIdleConnections = () => {
    const busy = new Set(Array.from(inProgress, ({ req }) => req.socket));
    for (const connection of connections) {
      if (busy.has(connection)) continue;
      // The client closes its side when it has the whole answer. If the program ended before that,
      // its container would lose what the client has not read yet.
      if (connection.bytesWritten > 0) connection.end();
      else connection.destroy();
    }
  };

  // It ends when everything that was in progress got its answer.
  const stop = () =>
    new Promise<void>((resolve) => {
      stopping = true;
      // The close() of net only stops accepting connections. It does not touch the open ones.
      NetServer.prototype.close.call(server, () => resolve());
      closeIdleConnections();
    });

  return { server, stop };
};
