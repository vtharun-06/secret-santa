import Redis from "ioredis";

const globalForRedis = globalThis as unknown as { __ssRedis?: Redis };

export function getRedis(): Redis {
  if (!globalForRedis.__ssRedis) {
    const url = process.env.REDIS_URL;
    if (!url) throw new Error("REDIS_URL is not set. Copy .env.example to .env.local and point it at a Redis server.");
    globalForRedis.__ssRedis = new Redis(url, { maxRetriesPerRequest: 3, lazyConnect: false });
  }
  return globalForRedis.__ssRedis;
}

/** Key prefix lets tests use an isolated namespace. */
export function keyPrefix(): string {
  return process.env.REDIS_PREFIX ?? "ss:";
}
