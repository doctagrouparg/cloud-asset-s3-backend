import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { expect, inject, onTestFinished, test, vi } from "vitest";
import { createUsersRepository } from "../src/modules/users/users.repository.js";
import { createUsersService } from "../src/modules/users/users.service.js";
import { hideSecrets } from "../src/shared/hide-secrets.js";
import { connect, createDatabase, migrate } from "./database.js";
import { localEnv, start } from "./program.js";
import { runInTerminal } from "./terminal.js";

vi.setConfig({ testTimeout: 30_000 });

const password = "una-buena-clave";

async function createMigratedDatabase() {
  const { ownerUrl, appUrl } = await createDatabase();
  await migrate(ownerUrl).endsWith(0);
  // With the user of the programs, and not with the one of the migrations.
  return { appUrl, db: connect(appUrl) };
}

// Inside the containers there is no "script" to open a terminal with.
const testInTerminal = test.skipIf(!inject("network"));

const createAdmin = (
  { DATABASE_URL = localEnv().DATABASE_URL, email = "Admin@Ejemplo.test", name = "Ana" },
  first = password,
  second = first,
) =>
  runInTerminal(
    [process.execPath, "--import", "tsx", "src/main.ts", "create-admin", email],
    [
      ["Nombre: ", `${name}\r`],
      ["Contraseña: ", `${first}\r`],
      ["Otra vez: ", `${second}\r`],
    ],
    { ...localEnv(), DATABASE_URL },
  );

testInTerminal("creates the first SUPER_ADMIN, and nothing the second time", async () => {
  const { appUrl, db } = await createMigratedDatabase();

  const { exitCode, screen } = await createAdmin({ DATABASE_URL: appUrl });

  expect(exitCode, screen).toBe(0);
  expect(screen).toContain("Listo: admin@ejemplo.test ya es SUPER_ADMIN");
  // Neither while it was typed nor after.
  expect(screen).not.toContain(password);
  const created = await db.user.findMany();
  expect(created).toMatchObject([
    { email: "admin@ejemplo.test", name: "Ana", role: "SUPER_ADMIN", enabled: true },
  ]);
  expect(created[0]?.passwordHash).toMatch(/^\$argon2id\$/);
  expect(JSON.stringify(created)).not.toContain(password);

  const again = await createAdmin({ DATABASE_URL: appUrl, email: "otro@ejemplo.test" });

  expect(again.exitCode, again.screen).toBe(1);
  expect(again.screen).toContain("Ya hay un SUPER_ADMIN");
  expect(await db.user.findMany()).toEqual(created);
});

// None of these gets to the database: it does not even have the table.
testInTerminal.each([
  ["one of 11 characters", "once-letras", undefined, "12 caracteres como mínimo"],
  ["one of the most common", "123456789012", undefined, "una de las más comunes"],
  ["one that is not the same the second time", password, `${password}2`, "no son iguales"],
  // The up arrow would write the first one again.
  ["one that was not typed again", password, "\u001b[A", "no son iguales"],
])("rejects %s, and says why", async (_, first, second, reason) => {
  const { exitCode, screen } = await createAdmin({}, first, second);

  expect(exitCode, screen).toBe(1);
  expect(screen).toContain(reason);
  expect(screen).not.toContain(first);
});

testInTerminal("creates nothing if the person cancels", async () => {
  const { exitCode, screen } = await runInTerminal(
    [process.execPath, "--import", "tsx", "src/main.ts", "create-admin", "admin@ejemplo.test"],
    [["Nombre: ", "\u0003"]],
    localEnv(),
  );

  expect(exitCode, screen).toBe(1);
  expect(screen).toContain("Cancelado");
  expect(screen).not.toContain("AbortError");
});

test.each([
  ["without a terminal, says how to have one", ["admin@ejemplo.test"], "-it"],
  ["asks for the email", [], "Falta el correo"],
  ["does not take the password as an argument", ["admin@ejemplo.test", password], "va solo"],
])("%s", async (_, args, message) => {
  const program = start(["src/main.ts", "create-admin", ...args], localEnv());

  await program.endsWith(1);

  expect(program.output).toContain(message);
  expect(program.output).not.toContain(password);
});

test("two at the same time create only one", async () => {
  const { db } = await createMigratedDatabase();
  const users = createUsersService(createUsersRepository(db));

  const results = await Promise.allSettled(
    ["ana@ejemplo.test", "eva@ejemplo.test"].map((email) =>
      users.createFirstSuperAdmin({ email, name: "Ana", password }),
    ),
  );

  expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await db.user.count()).toBe(1);
});

test("an error of Prisma with the data of a user does not take it to the log", async () => {
  for (const [name, value] of Object.entries(localEnv())) vi.stubEnv(name, value);
  const { prisma } = await import("../src/lib/prisma.js");
  onTestFinished(() => prisma.$disconnect());
  const user = { email: "ana@ejemplo.test", name: "Ana Real", passwordHash: "$argon2id$not-real" };

  // Prisma checks the values before it uses the database.
  const error = await prisma.user
    .create({ data: { ...user, role: "OWNER" as "SUPER_ADMIN" } })
    .catch((reason) => reason);

  for (const value of Object.values(user)) expect(error.message).toContain(value);
  const line = hideSecrets(JSON.stringify({ err: { message: error.message, stack: error.stack } }));
  expect(line).toContain("prisma.user.create()");
  for (const value of Object.values(user)) expect(line).not.toContain(value);
});

test("no route of the API creates a user", async () => {
  for (const [name, value] of Object.entries(localEnv())) vi.stubEnv(name, value);
  const { createApp } = await import("../src/app.js");
  const server = createApp().listen(0);
  onTestFinished(() => {
    server.close();
  });
  await once(server, "listening");
  const url = `http://localhost:${(server.address() as AddressInfo).port}/api/v1/users`;

  const response = await fetch(url, { method: "POST" });

  expect(response.status).toBe(404);
});
