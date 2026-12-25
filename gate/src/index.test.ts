import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createTestHarness } from "wrangler";

// The real engine of Workers, with the settings of the gate and an empty bucket.
const server = createTestHarness({ workers: [{ configPath: "wrangler.jsonc" }] });
const bucket = { Bucket: "cloud-asset-s3-local" };
let url: URL;

beforeAll(async () => {
  ({ url } = await server.listen());
});
afterAll(() => server.close());

// As the backend uses the storage.
const s3 = (secretAccessKey = "local") =>
  new S3Client({
    endpoint: new URL("/cdn-cgi/local/r2/s3", url).href,
    region: "auto",
    forcePathStyle: true,
    credentials: { accessKeyId: "local", secretAccessKey },
  });

test.each(["/", "/a/one/two/photo.webp", "/access/projects/1.json"])(
  "answers 404 to %s",
  async (path) => {
    expect((await fetch(new URL(path, url))).status).toBe(404);
  },
);

test("what a client of S3 uploads is what the gate reads, and nobody else", async () => {
  const file = { ...bucket, Key: "projects/1/prueba.webp" };
  // Bytes that are not text, and more than what goes in one piece.
  const Body = Uint8Array.from({ length: 300_000 }, (_, index) => index * 7);

  await s3().send(new PutObjectCommand({ ...file, Body, ContentType: "image/webp" }));

  const { MEDIOS } = await server.getWorker<Env>().getEnv();
  const object = await MEDIOS.get(file.Key);
  expect(object?.httpMetadata?.contentType).toBe("image/webp");
  expect(await object?.bytes()).toEqual(Body);
  expect((await fetch(new URL(file.Key, url))).status).toBe(404);
});

test("rejects a client of S3 with another key", async () => {
  const file = { ...bucket, Key: "rejected.webp" };

  const upload = s3("other").send(new PutObjectCommand({ ...file, Body: "x" }));

  await expect(upload).rejects.toMatchObject({ name: "SignatureDoesNotMatch" });
  await expect(s3().send(new GetObjectCommand(file))).rejects.toMatchObject({ name: "NoSuchKey" });
});
