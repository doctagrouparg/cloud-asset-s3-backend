// What never gets to the logs. Every line goes through here, so to hide something else it only has
// to be added to one of these two lists.
const hidden = "[hidden]";

// The value of any property with one of these in its name, however deep it is. "apikey" is also
// apiKey, x-api-key and API_KEY.
const names = [
  "pass",
  "secret",
  "token",
  "cookie",
  "session",
  "auth",
  "credential",
  "apikey",
  "accesskey",
  "signingkey",
  "encryptionkey",
  "privatekey",
  "rawheaders",
  // Who sends a file, how they called it and what it has inside.
  "email",
  "filename",
  "originalname",
  "body",
  "buffer",
  // PostgreSQL copies in its errors the row that it rejects, and Redis what it had to keep.
  "detail",
  "args",
];

// What can be recognized in the middle of any text, like an address or the message of an error.
const shapes = [
  // An API key. What is left says of which kind it is.
  /(?<=cas3_(?:admin_)?(?:live|test)_)[\w-]+/g,
  // The token of a signed address, /s/{token}/…, and the permission of an upload, /uploads/{…}.
  /(?<=\/(?:s|uploads)\/)[^/\s?]+/g,
  // What goes after the "?" of an address: a token, what someone looks for.
  /(?<=\?)[^\s=?]+=\S*/g,
  // The cookie of a session.
  /(?<=_session=)[^;\s]+/g,
  // The password of a connection: postgresql://user:password@host.
  /(?<=:\/\/[^\s/:@]*:)[^\s/]+(?=@)/g,
  // An email. In the paths of a stack there are also versions, like express@5.3.0.
  /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi,
  // All the values of a query. Prisma copies them when one is not valid.
  /(?<=invocation:\n\n)\{[\s\S]*?\n\}/g,
  // The row that made a migration fail.
  /(?<=\bdetail: )[\s\S]+?(?=\n\n|$)/gi,
];

const isBuffer = (value: unknown) =>
  typeof value === "object" && value !== null && "type" in value && value.type === "Buffer";

const hide = (name: string, value: unknown) => {
  const plainName = name.replace(/[-_]/g, "").toLowerCase();
  if (isBuffer(value) || names.some((secret) => plainName.includes(secret))) return hidden;
  if (typeof value !== "string") return value;
  return shapes.reduce((text, shape) => text.replace(shape, hidden), value);
};

// Takes a line of the log, in JSON, and returns it without them.
export const hideSecrets = (line: string) => `${JSON.stringify(JSON.parse(line), hide)}\n`;
