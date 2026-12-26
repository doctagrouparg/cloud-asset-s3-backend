import { hash, randomUUID } from "node:crypto";
import { isIPv6 } from "node:net";
import type { Redis } from "ioredis";
import { RateLimitedError } from "../../shared/errors/app-error.js";

const period = 15 * 60_000;
// How many can fail in that time. The one of the address is higher because a whole office can have
// the same one.
const limits = { email: 5, network: 20 };

// What was tried. The codes of the second factor have their own counter for each email: if not, whoever
// has the password would put it back to zero each time, and could go on trying codes.
type Kind = "password" | "code";

// Each counter has the time of its attempts. If one is full, it says how long until its oldest one
// does not count any more. If not, it adds this one to both. Redis runs it whole, so the ones that
// arrive together cannot all see that there was still room.
const addScript = `
  local now, period, id = tonumber(ARGV[1]), tonumber(ARGV[2]), ARGV[3]
  local wait = 0
  for i, counter in ipairs(KEYS) do
    redis.call("ZREMRANGEBYSCORE", counter, "-inf", now - period)
    if redis.call("ZCARD", counter) >= tonumber(ARGV[3 + i]) then
      local oldest = redis.call("ZRANGE", counter, 0, 0, "WITHSCORES")[2]
      wait = math.max(wait, oldest + period - now)
    end
  end
  if wait > 0 then return wait end

  for _, counter in ipairs(KEYS) do
    redis.call("ZADD", counter, now, id)
    redis.call("PEXPIRE", counter, period)
  end
  return 0
`;

// With IPv6, each house or server has all the addresses that start with the same four groups. If
// each one counted apart, whoever tries passwords would never run out of them.
const networkOf = (ip: string) => {
  if (!isIPv6(ip) || ip.includes(".")) return ip;
  const [start = "", end] = ip.split("::");
  const groups = start.split(":");
  const last = end?.split(":") ?? [];
  // What "::" leaves out.
  const zeros = Array(8 - groups.length - last.length).fill("0");
  return [...groups, ...zeros, ...last].slice(0, 4).join(":");
};

// Redis does not need to know who it is. And whoever signs in can write an email of any length.
const counterOf = (kind: string, value: string) =>
  `login-attempts:${kind}:${hash("sha256", value, "base64url")}`;

export const createLoginAttempts = (redis: Redis, now: () => Date) => ({
  // Runs "check", which failed if "user" is null. If too many failed before, it does not even run.
  async limit<Result extends { user: unknown }>(
    { kind, email, ip }: { kind: Kind; email: string; ip: string | undefined },
    check: () => Promise<Result>,
  ) {
    // Redis would count it later, when it is back, and nobody is going to check this one.
    if (redis.status !== "ready") throw new Error("Redis is not ready: nobody can sign in");

    const byEmail = counterOf(kind, email);
    const byNetwork = counterOf("network", networkOf(`${ip}`));
    const id = randomUUID();
    try {
      // It counts before the check, which is slow: many at the same time would all get to it.
      const wait = await redis.eval(
        addScript,
        2,
        byEmail,
        byNetwork,
        now().getTime(),
        period,
        id,
        limits.email,
        limits.network,
      );
      if (Number(wait) > 0) throw new RateLimitedError(Math.ceil(Number(wait) / 1_000));

      const result = await check();
      // The one of the address only forgets this one. If not, whoever has an account could empty it.
      if (result.user) await redis.multi().del(byEmail).zrem(byNetwork, id).exec();
      return result;
    } catch (error) {
      // Nobody checked it, so it did not fail. If Redis is stuck, it does everything later and in
      // order, so this does not wait. If this fails too, the first error is the one that matters.
      redis
        .multi()
        .zrem(byEmail, id)
        .zrem(byNetwork, id)
        .exec()
        .catch(() => {});
      throw error;
    }
  },
});

export type LoginAttempts = ReturnType<typeof createLoginAttempts>;
