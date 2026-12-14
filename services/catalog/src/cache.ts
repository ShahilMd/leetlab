import { createHash, randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import type { CatalogRepository } from "./repository";

const generationKey = "leetlab:catalog:public:v1:generation";
const ttlSeconds = 30;

export function createCatalogReadCache(redis: Redis, readVersion: () => Promise<string>) {
  async function cacheKey(kind: string, input: unknown): Promise<string | undefined> {
    try {
      let generation = await redis.get(generationKey);
      if (!generation) {
        const candidate = randomUUID();
        const created = await redis.set(generationKey, candidate, "NX");
        generation = created ? candidate : await redis.get(generationKey);
      }
      if (!generation) return undefined;
      const version = await readVersion();
      const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      return `leetlab:catalog:public:v1:${generation}:${version}:${kind}:${hash}`;
    } catch {
      return undefined;
    }
  }

  async function cached<T>(kind: string, input: unknown, read: () => Promise<T>): Promise<T> {
    const key = await cacheKey(kind, input);
    if (!key) return read();
    try {
      const hit = await redis.get(key);
      if (hit !== null) return JSON.parse(hit) as T;
    } catch {
      return read();
    }
    const value = await read();
    if (value !== null) {
      // A commit changes the database version before its event arrives. Later reads
      // cannot reuse pre-commit entries even when JetStream delivery is delayed.
      await redis.set(key, JSON.stringify(value), "EX", ttlSeconds).catch(() => undefined);
    }
    return value;
  }

  return cached;
}

export function createCatalogCache(
  redis: Redis,
  repository: CatalogRepository,
  readVersion: () => Promise<string>,
): CatalogRepository {
  const cached = createCatalogReadCache(redis, readVersion);
  return {
    list: (query) => cached("list", query, () => repository.list(query)),
    getPublic: (id) => cached("detail", id, () => repository.getPublic(id)),
  };
}

export async function invalidateCatalogCache(redis: Redis): Promise<void> {
  await redis.set(generationKey, randomUUID());
}
