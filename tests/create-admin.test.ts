import { expect, inject, test, vi } from "vitest";
import { createUsersModule } from "../src/modules/users/index.js";
import { hideSecrets } from "../src/shared/hide-secrets.js";
import { startApi } from "./api.js";
import { createMigratedDatabase } from "./database.js";
import { localEnv, start } from "./program.js";
import { runInTerminal } from "./terminal.js";

vi.setConfig({ testTimeout: 30_000 });

const password = "una-buena-clave";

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
  const created = await db.orm.public.User.all();
  expect(created).toMatchObject([
    { email: "admin@ejemplo.test", name: "Ana", role: "SUPER_ADMIN", enabled: true },
  ]);
  expect(created[0]?.passwordHash).toMatch(/^\$argon2id\$/);
  expect(JSON.stringify(created)).not.toContain(password);

  const again = await createAdmin({ DATABASE_URL: appUrl, email: "otro@ejemplo.test" });

  expect(again.exitCode, again.screen).toBe(1);
  expect(again.screen).toContain("Ya hay un SUPER_ADMIN");
  expect(await db.orm.public.User.all()).toEqual(created);

  const records = await db.orm.public.AuditLog.all();
  expect(records).toMatchObject([
    {
      actorType: "SYSTEM",
      actorName: "create-admin",
      action: "user.created",
      resourceId: created[0]?.id,
      projectId: null,
      changes: {
        email: { to: "admin@ejemplo.test" },
        name: { to: "Ana" },
        role: { to: "SUPER_ADMIN" },
      },
    },
  ]);
  for (const secret of [password, `${created[0]?.passwordHash}`]) {
    expect(JSON.stringify(records)).not.toContain(secret);
  }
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
  const users = createUsersModule({ db }).service;

  const results = await Promise.allSettled(
    ["ana@ejemplo.test", "eva@ejemplo.test"].map((email) =>
      users.createFirstSuperAdmin({ email, name: "Ana", password }),
    ),
  );

  expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await db.orm.public.User.all()).toHaveLength(1);
});

test("an error of the database with the data of a user does not take it to the log", async () => {
  const { db } = await createMigratedDatabase();
  const user = { email: "ana@ejemplo.test", name: "Ana Real", passwordHash: "$argon2id$not-real" };

  const error = await db.orm.public.User.create({
    ...user,
    role: "OWNER" as "SUPER_ADMIN",
  }).catch((reason) => reason);

  // PostgreSQL copies the whole row.
  for (const value of Object.values(user)) expect(error.detail).toContain(value);
  const { message, stack } = error;
  const line = hideSecrets(JSON.stringify({ err: { ...error, message, stack } }));
  expect(line).toContain("violates check constraint");
  for (const value of Object.values(user)) expect(line).not.toContain(value);
});

test("no route of the API creates a user", async () => {
  const { url } = await startApi();

  const response = await fetch(`${url}/api/v1/users`, { method: "POST" });

  expect(response.status).toBe(404);
});
