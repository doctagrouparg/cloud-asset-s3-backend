import { randomUUID } from "node:crypto";
import { expect, inject, test, vi } from "vitest";
import {
  adminUrl,
  ana,
  cookieName,
  createUser,
  eva,
  openBrowser,
  password,
  startApi,
} from "./api.js";
import { runSql } from "./database.js";
import { startProxy } from "./proxy.js";

vi.setConfig({ testTimeout: 30_000 });

const wrong = { email: ana.email, password: "otra-buena-clave" };
const nobody = () => ({ email: `${randomUUID()}@ejemplo.test`, password });
const from = (ip: string) => ({ "X-Forwarded-For": ip });

const failed = { status: 401, retryAfter: null };
const limited = (minutes = 15) => ({
  status: 429,
  retryAfter: `${minutes * 60}`,
  body: { error: { code: "RATE_LIMITED" } },
});

// Tries as many times as the test says, one after the other, and checks that all fail the same.
async function fail(
  url: string,
  times: number,
  credentials: () => object = () => wrong,
  headers = {},
) {
  for (let attempt = 1; attempt <= times; attempt++) {
    const answer = await openBrowser(url).logIn(credentials(), headers);
    expect(answer, `attempt ${attempt}`).toMatchObject(failed);
  }
}

test("after 5 that fail, the right password has to wait until 15 minutes pass", async () => {
  const { db, url, wait } = await startApi();
  await createUser(db);
  await fail(url, 5);

  expect(await openBrowser(url).logIn()).toMatchObject(limited(15));
  wait({ minutes: 14 });
  // The ones that were rejected do not make the wait any longer.
  expect(await openBrowser(url).logIn()).toMatchObject(limited(1));
  wait({ minutes: 1 });
  expect(await openBrowser(url).logIn()).toMatchObject({ status: 200 });
});

test("with an email that nobody has, the answers are the same", async () => {
  const { db, url } = await startApi();
  await createUser(db);
  const answersTo = async (email: string) => {
    const answers = [];
    for (let attempt = 1; attempt <= 6; attempt++) {
      const { body, ...answer } = await openBrowser(url).logIn({ ...wrong, email });
      const error = { ...body.error, requestId: "" };
      answers.push({ ...answer, requestId: "", body: { error } });
    }
    return answers;
  };

  const answers = await answersTo(ana.email);

  expect(answers.map(({ status }) => status)).toEqual([401, 401, 401, 401, 401, 429]);
  expect(await answersTo("nadie@ejemplo.test")).toEqual(answers);
});

test("signing in puts the counter back to zero", async () => {
  const { db, url } = await startApi();
  await createUser(db);

  await fail(url, 4);
  expect(await openBrowser(url).logIn()).toMatchObject({ status: 200 });

  await fail(url, 5);
  expect(await openBrowser(url).logIn()).toMatchObject(limited());
});

test("each one stops counting after its own 15 minutes", async () => {
  const { url, wait } = await startApi();

  await fail(url, 1);
  wait({ minutes: 14 });
  await fail(url, 4);
  expect(await openBrowser(url).logIn(wrong)).toMatchObject(limited(1));

  wait({ minutes: 1 });
  await fail(url, 1);
  expect(await openBrowser(url).logIn(wrong)).toMatchObject(limited(14));
});

test("the ones that arrive together do not get past the limit", async () => {
  const { url } = await startApi();

  const answers = await Promise.all(
    Array.from({ length: 20 }, () => openBrowser(url).logIn(wrong)),
  );

  expect(answers.filter(({ status }) => status === 401)).toHaveLength(5);
  expect(answers.filter(({ status }) => status === 429)).toHaveLength(15);
});

test("after 20 that fail from an address nobody signs in from it, and the rest do", async () => {
  const { db, url } = await startApi();
  await createUser(db);
  await createUser(db, eva);
  const [office, home] = [from("203.0.113.7"), from("198.51.100.1")];

  await fail(url, 19, nobody, office);
  // Whoever has an account cannot use it to go on trying.
  expect(await openBrowser(url).logIn(undefined, office)).toMatchObject({ status: 200 });
  await fail(url, 1, nobody, office);

  expect(await openBrowser(url).logIn(undefined, office)).toMatchObject(limited());
  const other = { email: eva.email, password };
  expect(await openBrowser(url).logIn(other, home)).toMatchObject({ status: 200 });
});

test("with IPv6, all the addresses of a house or a server count as one", async () => {
  const { url } = await startApi();
  // Four of the same network. "::" is where the zeros were.
  for (const ip of ["7:1:2:3:4", "7::4", "7:1::4", "7:1:2::"]) {
    await fail(url, 5, nobody, from(`2001:db8:0:${ip}`));
  }

  const answer = await openBrowser(url).logIn(nobody(), from("2001:db8::7:9:9:9:9"));

  expect(answer).toMatchObject(limited());
  await fail(url, 1, nobody, from("2001:db8:0:8::4"));
});

test("without Redis nobody new signs in, who already did goes on, and nothing is counted", async () => {
  const redis = await startProxy(inject("redisUrl"));
  const { db, url } = await startApi({ redisUrl: redis.url });
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();

  await redis.turnOff();
  for (let attempt = 1; attempt <= 5; attempt++) {
    expect(await openBrowser(url).logIn()).toMatchObject({
      status: 500,
      setCookie: undefined,
      body: { error: { code: "INTERNAL_ERROR" } },
    });
  }
  expect(await browser.getSession()).toMatchObject({ status: 200 });

  await redis.turnOn();
  await vi.waitFor(
    async () => expect(await openBrowser(url).logIn()).toMatchObject({ status: 200 }),
    { timeout: 10_000 },
  );
  expect(await browser.logOut()).toMatchObject({ status: 200 });
});

test("if Redis is stuck nobody waits for it, and nothing is counted when it is free", async () => {
  const proxy = await startProxy(inject("redisUrl"));
  const { db, url, redis } = await startApi({ redisUrl: proxy.url });
  await createUser(db);

  proxy.getStuck();
  const start = performance.now();
  const answers = await Promise.all(Array.from({ length: 5 }, () => openBrowser(url).logIn()));
  expect(answers.map(({ status }) => status)).toEqual([500, 500, 500, 500, 500]);
  // The two seconds of one command. Forgetting the attempt is another one, and nobody waits for it.
  expect(performance.now() - start).toBeLessThan(3_500);

  proxy.getFree();
  expect(await openBrowser(url).logIn()).toMatchObject({ status: 200 });
  expect(await redis.keys(`${redis.options.keyPrefix}*`)).toEqual([]);
});

test("the ones that could not be checked do not count", async () => {
  const { db, ownerUrl, url } = await startApi();
  await createUser(db);

  await runSql(ownerUrl, 'ALTER TABLE "User" RENAME TO "Broken"');
  for (let attempt = 1; attempt <= 20; attempt++) {
    expect(await openBrowser(url).logIn()).toMatchObject({ status: 500 });
  }
  await runSql(ownerUrl, 'ALTER TABLE "Broken" RENAME TO "User"');

  expect(await openBrowser(url).logIn()).toMatchObject({ status: 200 });
});

test("Redis does not get the email or the address, and forgets them", async () => {
  const { redis, url } = await startApi();

  await fail(url, 1, () => wrong, from("203.0.113.7"));

  const keys = await redis.keys(`${redis.options.keyPrefix}*`);
  expect(keys).toHaveLength(2);
  expect(keys.join()).not.toMatch(/ana|203/);
  for (const key of keys) {
    const ms = await redis.pttl(key.replace(`${redis.options.keyPrefix}`, ""));
    expect(ms).toBeGreaterThan(14 * 60_000);
  }
});

const site = "https://otro-sitio.test";

test.each([
  ["without the token", { "X-CSRF-Token": undefined }],
  ["with an invented token", { "X-CSRF-Token": "a".repeat(43) }],
  ["with one of another length", { "X-CSRF-Token": "a" }],
  ["from another site", { Origin: site }],
  ["from another address of the same domain", { Origin: "http://media.localhost" }],
  ["from the same address with another protocol", { Origin: "https://admin.localhost" }],
  ["from nobody knows where", { Origin: "null" }],
  ["without saying from where", { Origin: undefined }],
  [
    "from another site that says that the API has its address",
    { Origin: site, Host: "otro-sitio.test", "X-Forwarded-Host": "otro-sitio.test" },
  ],
])("a change %s is rejected, and changes nothing", async (_, headers) => {
  const { db, url, wait } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();
  const before = await db.orm.public.Session.all();
  wait({ minutes: 5 });

  const answer = await browser.logOut(headers);

  const body = { error: { code: "FORBIDDEN" } };
  expect(answer).toMatchObject({ status: 403, setCookie: undefined, body });
  expect(await db.orm.public.Session.all()).toEqual(before);
  // Reading needs none of the two.
  expect(await browser.getSession({ Origin: site })).toMatchObject({ status: 200 });
});

test("another site cannot use a form, neither to change something nor to sign somebody in", async () => {
  const { db, url } = await startApi();
  await createUser(db);
  const browser = openBrowser(url);
  await browser.logIn();
  const open = await db.orm.public.Session.all();
  const headers = { Origin: site, "X-CSRF-Token": undefined };

  // A form can only send these three types. With the last one, the text can be a JSON.
  for (const type of ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"]) {
    const form = { ...headers, "Content-Type": type };
    const credentials = JSON.stringify({ email: ana.email, password });
    expect(await browser.send("POST", "/auth/logout", "a=b", form)).toMatchObject({ status: 403 });
    expect(await browser.send("POST", "/auth/login", credentials, form)).toMatchObject({
      status: 403,
    });
  }
  expect(await openBrowser(url).logIn(undefined, headers)).toMatchObject({ status: 403 });

  expect(await db.orm.public.Session.all()).toEqual(open);
});

test("each session has its own token, in every answer that says who is signed in", async () => {
  const { db, url } = await startApi();
  await createUser(db);
  const [first, second] = [openBrowser(url), openBrowser(url)];
  await first.logIn();
  await second.logIn();
  expect(first.csrfToken()).not.toBe(second.csrfToken());

  // As after loading the page again: only the cookie is left.
  const reloaded = openBrowser(url, `${cookieName}=${first.token()}`);
  await reloaded.getSession();
  expect(reloaded.csrfToken()).toBe(first.csrfToken());

  expect(await first.logOut({ "X-CSRF-Token": second.csrfToken() })).toMatchObject({ status: 403 });
  expect(await reloaded.logOut({ Origin: adminUrl })).toMatchObject({ status: 200 });
});
