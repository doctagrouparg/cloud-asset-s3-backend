import { hostname } from "node:os";
import { service } from "../shared/logger.js";
import { logRedisError, redis } from "./redis.js";

// The workers and the scheduler do not answer requests, so they leave a heartbeat in Redis. It has
// the name of the container: if not, a new version would look fine because of the previous one.
const key = `heartbeat:${service}:${hostname()}`;

export function startHeartbeat() {
  // After three minutes without another one, Redis deletes it.
  const beat = () => redis.set(key, new Date().toISOString(), "EX", 180).catch(logRedisError);
  beat();
  setInterval(beat, 60_000);
}

export const hasHeartbeat = async () => (await redis.exists(key)) === 1;
