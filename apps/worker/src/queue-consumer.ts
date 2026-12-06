import { S3Client } from "@aws-sdk/client-s3";
import { PrismaClient } from "@video-platform/database";
import {
  VIDEO_TRANSCODE_QUEUE_NAME,
  type TranscodeVideoJob
} from "@video-platform/shared-types";
import { Worker } from "bullmq";
import dotenv from "dotenv";
import { resolve } from "node:path";
import { transcodeVideo } from "./transcoder";

dotenv.config({ path: resolve(process.cwd(), "../../.env") });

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

function createS3Client() {
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new Error(
      "S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be configured together"
    );
  }

  return new S3Client({
    region: process.env.S3_REGION ?? "us-east-1",
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
    credentials:
      accessKeyId && secretAccessKey
        ? { accessKeyId, secretAccessKey }
        : undefined
  });
}

async function startQueueConsumer() {
  const redisUrl = process.env.REDIS_URL;
  const bucket = process.env.S3_BUCKET;
  if (!redisUrl || !bucket || !process.env.DATABASE_URL) {
    throw new Error("REDIS_URL, S3_BUCKET, and DATABASE_URL are required");
  }

  const concurrency = Number(process.env.TRANSCODE_CONCURRENCY ?? "1");
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("TRANSCODE_CONCURRENCY must be a positive integer");
  }

  const prisma = new PrismaClient();
  const s3 = createS3Client();
  await prisma.$connect();

  const worker = new Worker<TranscodeVideoJob>(
    VIDEO_TRANSCODE_QUEUE_NAME,
    async (job) => {
      try {
        await transcodeVideo(job.data.videoId, prisma, s3, bucket);
        return { videoId: job.data.videoId, status: "READY" };
      } catch (error) {
        if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
          try {
            await prisma.video.updateMany({
              where: { id: job.data.videoId, status: "PROCESSING" },
              data: { status: "FAILED" }
            });
          } catch (updateError) {
            console.error(
              `Could not mark video ${job.data.videoId} as failed`,
              updateError
            );
          }
        }
        throw error;
      }
    },
    {
      connection: redisConnection(redisUrl),
      concurrency
    }
  );

  worker.on("completed", (job) => {
    console.info(`Transcoding completed for video ${job.data.videoId}`);
  });
  worker.on("failed", (job, error) => {
    if (!job) {
      console.error("Transcoding job failed before it could be identified", error);
      return;
    }

    console.error(`Transcoding attempt failed for video ${job.data.videoId}`, error);
  });
  worker.on("error", (error) => {
    console.error("Video transcoding worker error", error);
  });
  worker.on("ready", () => {
    console.info(`Listening on queue ${VIDEO_TRANSCODE_QUEUE_NAME}`);
  });

  let shutdownPromise: Promise<void> | undefined;
  const shutdown = () => {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        try {
          await worker.close();
        } finally {
          try {
            await prisma.$disconnect();
          } finally {
            s3.destroy();
          }
        }
      })();
    }
    return shutdownPromise;
  };

  process.once("SIGINT", () => {
    void shutdown().catch((error: unknown) => {
      console.error("Worker shutdown failed", error);
      process.exitCode = 1;
    });
  });
  process.once("SIGTERM", () => {
    void shutdown().catch((error: unknown) => {
      console.error("Worker shutdown failed", error);
      process.exitCode = 1;
    });
  });
}

void startQueueConsumer().catch((error: unknown) => {
  console.error("Could not start transcoding worker", error);
  process.exitCode = 1;
});
