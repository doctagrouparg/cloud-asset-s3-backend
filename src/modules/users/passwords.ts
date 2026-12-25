import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

// What RFC 9106 recommends when memory is not plenty: 64 MB for each password.
const cost = { memory: 65_536, passes: 3, parallelism: 4 };

const derive = (password: string, nonce: Buffer, settings: typeof cost) =>
  promisify(argon2)("argon2id", {
    ...settings,
    // Two keyboards can write the same "ñ" with different bytes.
    message: password.normalize(),
    nonce,
    tagLength: 32,
  });

const encode = (bytes: Buffer) => bytes.toString("base64").replaceAll("=", "");

// The result says how it was made, so the cost can change later and the old ones still work.
const format = (nonce: Buffer, hash: Buffer) => {
  const { memory, passes, parallelism } = cost;
  const settings = `m=${memory},t=${passes},p=${parallelism}`;
  return `$argon2id$v=19$${settings}$${encode(nonce)}$${encode(hash)}`;
};

export async function hashPassword(password: string) {
  const nonce = randomBytes(16);
  return format(nonce, await derive(password, nonce, cost));
}

const parts = /m=(?<memory>\d+),t=(?<passes>\d+),p=(?<parallelism>\d+)\$(?<nonce>.+)\$(?<hash>.+)$/;

// No password has this one.
const nobodysHash = format(Buffer.alloc(16), Buffer.alloc(32));

// Says if the hash is the one of that password. Without a hash it says no, in the same time.
export async function checkPassword(password: string, passwordHash = nobodysHash) {
  const { memory, passes, parallelism, nonce, hash } = passwordHash.match(parts)?.groups ?? {};
  const derived = await derive(password, Buffer.from(`${nonce}`, "base64"), {
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
  });
  return timingSafeEqual(derived, Buffer.from(`${hash}`, "base64"));
}
