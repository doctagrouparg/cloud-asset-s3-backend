import { argon2, randomBytes } from "node:crypto";
import { promisify } from "node:util";

// What RFC 9106 recommends when memory is not plenty: 64 MB for each password.
const cost = { memory: 65_536, passes: 3, parallelism: 4 };

const encode = (bytes: Buffer) => bytes.toString("base64").replaceAll("=", "");

// The result says how it was made, so the cost can change later and the old ones still work.
export async function hashPassword(password: string) {
  const nonce = randomBytes(16);
  const hash = await promisify(argon2)("argon2id", {
    ...cost,
    // Two keyboards can write the same "ñ" with different bytes.
    message: password.normalize(),
    nonce,
    tagLength: 32,
  });
  const { memory, passes, parallelism } = cost;
  const settings = `m=${memory},t=${passes},p=${parallelism}`;
  return `$argon2id$v=19$${settings}$${encode(nonce)}$${encode(hash)}`;
}
