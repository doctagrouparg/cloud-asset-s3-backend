import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createUsersModule, newUserSchema } from "../modules/users/index.js";
import { AppError } from "../shared/errors/app-error.js";

const { stdin, stdout, stderr } = process;

const end = (message: string): never => {
  stderr.write(`${message}\n`);
  process.exit(1);
};

const [, , , email, ...others] = process.argv;
// The password is never an argument: it would stay in the history of the terminal.
if (!email || others.length > 0) end("Falta el correo, y va solo: create-admin admin@ejemplo.test");
if (!stdin.isTTY) end("Hace falta una terminal. Con docker exec o docker run, agregá -it");

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) stdout.write(chunk);
    done();
  },
});
// Without a history: with the up arrow, it would write the password again when it asks to repeat it.
const terminal = createInterface({ input: stdin, output, terminal: true, historySize: 0 });

const askHidden = async (question: string) => {
  stdout.write(question);
  hidden = true;
  const answer = await terminal.question("");
  hidden = false;
  stdout.write("\n");
  return answer;
};

try {
  const name = await terminal.question("Nombre: ");
  const password = await askHidden("Contraseña: ");
  if (password !== (await askHidden("Otra vez: "))) end("Las contraseñas no son iguales");
  terminal.close();

  const user = newUserSchema.parse({ email, name, password });
  await createUsersModule({ db: prisma }).service.createFirstSuperAdmin(user);
  stdout.write(`Listo: ${user.email} ya es SUPER_ADMIN\n`);
} catch (error) {
  if (error instanceof z.ZodError) end(error.issues.map(({ message }) => message).join("\n"));
  if (error instanceof AppError) end(error.message);
  // Ctrl+C or Ctrl+D while it was asking.
  if (error instanceof Error && error.name === "AbortError") end("\nCancelado: no se creó nada");
  throw error;
} finally {
  await prisma.$disconnect();
}
