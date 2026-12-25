import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { pipeline } from "node:stream";

// Stands between a program and PostgreSQL or Redis. Turning it off is like turning them off, but
// only for that program: the tests of the other files use the same ones at the same time.
export async function startProxy(target: string) {
  const { hostname, port } = new URL(target);
  const clients = new Set<Socket>();
  const proxy = createServer((client) => {
    clients.add(client);
    pipeline(client, connect(Number(port), hostname), client, () => clients.delete(client));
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
    async turnOn() {
      await once(proxy.listen(proxyPort), "listening");
    },
  };
}
