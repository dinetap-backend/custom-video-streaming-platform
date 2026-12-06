import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Queue } from "bullmq";
import {
  VIDEO_TRANSCODE_JOB_NAME,
  VIDEO_TRANSCODE_QUEUE_NAME,
  type TranscodeVideoJob
} from "@video-platform/shared-types";

function redisConnection(redisUrl: string) {
  const url = new URL(redisUrl);
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("REDIS_URL must use the redis:// or rediss:// protocol");
  }

  const db = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0;
  if (!Number.isInteger(db) || db < 0) {
    throw new Error("REDIS_URL must contain a valid database number");
  }

  return {
    host: url.hostname,
    port: Number(url.port || (url.protocol === "rediss:" ? 6380 : 6379)),
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db,
    tls: url.protocol === "rediss:" ? {} : undefined,
    maxRetriesPerRequest: null
  };
}

@Injectable()
export class VideoTranscodingQueue implements OnModuleDestroy {
  private readonly queue: Queue<TranscodeVideoJob>;

  constructor(config: ConfigService) {
    this.queue = new Queue<TranscodeVideoJob>(VIDEO_TRANSCODE_QUEUE_NAME, {
      connection: redisConnection(config.getOrThrow<string>("REDIS_URL"))
    });
  }

  async enqueue(videoId: string): Promise<void> {
    await this.queue.add(
      VIDEO_TRANSCODE_JOB_NAME,
      { videoId },
      {
        jobId: videoId,
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: true,
        removeOnFail: 1000
      }
    );
  }

  getRedisClient() {
    return this.queue.client;
  }

  onModuleDestroy() {
    return this.queue.close();
  }
}
