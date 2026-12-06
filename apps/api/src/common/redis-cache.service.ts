import { Injectable } from "@nestjs/common";
import { VideoTranscodingQueue } from "../modules/videos/video-transcoding-queue.service";

@Injectable()
export class RedisCacheService {
  constructor(private readonly transcodingQueue: VideoTranscodingQueue) {}

  async get<T>(key: string): Promise<T | undefined> {
    const client = await this.transcodingQueue.getRedisClient();
    const entry = await client.get(key);
    if (entry === null) {
      return undefined;
    }

    try {
      return JSON.parse(entry) as T;
    } catch (error) {
      await client.del(key);
      throw new Error(`Redis cache entry "${key}" contains invalid JSON`, {
        cause: error
      });
    }
  }

  async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
      throw new Error(`Value for Redis cache key "${key}" is not serializable`);
    }

    const client = await this.transcodingQueue.getRedisClient();
    if (ttlSeconds === undefined) {
      await client.set(key, serialized);
      return;
    }
    await client.set(key, serialized, { EX: ttlSeconds });
  }

  async delete(key: string): Promise<void> {
    const client = await this.transcodingQueue.getRedisClient();
    await client.del(key);
  }

  async getOrSet<T>(
    key: string,
    ttlSeconds: number,
    load: () => Promise<T>,
    shouldCache: (value: T) => boolean = () => true
  ): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== undefined) {
      return cached;
    }

    const value = await load();
    if (shouldCache(value)) {
      await this.set(key, value, ttlSeconds);
    }
    return value;
  }
}
