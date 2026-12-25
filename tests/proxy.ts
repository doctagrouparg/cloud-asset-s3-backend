import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { pipeline } from "node:stream";

// Stands between a program and PostgreSQL or Redis. Turning it off is like turning them off, but
// only for that program: the tests of the other files use the same ones at the same time.
export async function startProxy(target: string) {
  const { hostname, port } = new URL(target);
  const clients = new Set<Socket>();
  const targets = new Set<Socket>();
  const proxy = createServer((client) => {
    const target = connect(Number(port), hostname);
    clients.add(client);
    targets.add(target);
    pipeline(client, target, client, () => {
      clients.delete(client);
      targets.delete(target);
    });
  });
  await once(proxy.listen(0), "listening");
  const { port: proxyPort } = proxy.address() as AddressInfo;

  return {
    url: Object.assign(new URL(target), { hostname: "localhost", port: proxyPort }).href,
    async turnOff() {
      proxy.close();
      for (const client of clients) client.destroy();
      await once(proxy, "close");
    },
    // As if it was stuck: the connections are open, and what they ask gets there when it is free.
    getStuck() {
      for (const target of targets) target.cork();
    },
    getFree() {
      for (const target of targets) target.uncork();
    },
    async turnOn() {
      await once(proxy.listen(proxyPort), "listening");
    },
  };
}
