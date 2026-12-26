import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const algorithm = "aes-256-gcm";
const nonceLength = 12;
const authTagLength = 16;

// For the secrets that the platform has to read again. The ones that it only compares, like a
// password, are kept as a hash.
//
// "owner" says whose it is, and it is not a secret. Without it, whoever can write in the database could
// copy their own secret to the row of another person, and it would work there.
export const createEncryption = (key: Buffer) => ({
  encrypt(text: string, owner: string) {
    const nonce = randomBytes(nonceLength);
    const cipher = createCipheriv(algorithm, key, nonce, { authTagLength });
    cipher.setAAD(Buffer.from(owner));
    const encrypted = [cipher.update(text, "utf8"), cipher.final()];
    return Buffer.concat([nonce, ...encrypted, cipher.getAuthTag()]).toString("base64url");
  },

  // It fails if the key or the owner are others, or if somebody changed it.
  decrypt(encrypted: string, owner: string) {
    const bytes = Buffer.from(encrypted, "base64url");
    const nonce = bytes.subarray(0, nonceLength);
    const decipher = createDecipheriv(algorithm, key, nonce, { authTagLength });
    decipher.setAAD(Buffer.from(owner));
    decipher.setAuthTag(bytes.subarray(-authTagLength));
    const text = decipher.update(bytes.subarray(nonceLength, -authTagLength), undefined, "utf8");
    return text + decipher.final("utf8");
  },
});

export type Encryption = ReturnType<typeof createEncryption>;
