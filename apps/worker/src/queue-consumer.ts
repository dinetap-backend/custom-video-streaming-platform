import { S3Client } from "@aws-sdk/client-s3";
import { PrismaClient } from "@video-platform/database";
import {
  VIDEO_TRANSCODE_QUEUE_NAME,
  type TranscodeVideoJob
} from "@video-platform/shared-types";
import { Worker } from "bullmq";
import dotenv from "dotenv";
import pino from "pino";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { resolve } from "node:path";
import { transcodeVideo } from "./transcoder";

// Node gives up on each address after 250 ms by default, which is shorter than
// the round trip to a distant storage region and makes requests fail randomly.
setDefaultAutoSelectFamilyAttemptTimeout(2500);

dotenv.config({ path: resolve(process.cwd(), "../../.env") });

const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: "video-transcoding-worker" }
});

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}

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
    // Not every S3-compatible provider accepts the SDK's default checksums.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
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
  const outputBucket = process.env.S3_OUTPUT_BUCKET?.trim() || bucket;
  if (process.env.CDN_BASE_URL?.trim() && outputBucket === bucket) {
    throw new Error(
      "CDN_BASE_URL requires S3_OUTPUT_BUCKET to be separate from the private S3_BUCKET"
    );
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
        await transcodeVideo(job.data.videoId, prisma, s3, bucket, outputBucket);
        return { videoId: job.data.videoId, status: "READY" };
      } catch (error) {
        if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
          try {
            await prisma.video.updateMany({
              where: { id: job.data.videoId, status: "PROCESSING" },
              data: {
                status: "FAILED",
                processingError:
                  "Transcoding failed after several attempts. Check that the source is a supported, valid video and upload it again."
              }
            });
          } catch (updateError) {
            logger.error(
              { err: asError(updateError), videoId: job.data.videoId },
              "Could not mark video as failed"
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

  worker.on("active", (job) => {
    logger.info(
      { videoId: job.data.videoId, attemptsMade: job.attemptsMade },
      "Video transcoding started"
    );
  });
  worker.on("completed", (job) => {
    logger.info(
      { videoId: job.data.videoId },
      "Video transcoding completed"
    );
  });
  worker.on("failed", (job, error) => {
    if (!job) {
      logger.error(
        { err: asError(error) },
        "Transcoding job failed before it could be identified"
      );
      return;
    }

    logger.error(
      {
        err: asError(error),
        videoId: job.data.videoId,
        attemptsMade: job.attemptsMade,
        attempts: job.opts.attempts
      },
      "Video transcoding attempt failed"
    );
  });
  worker.on("error", (error) => {
    logger.error({ err: error }, "Video transcoding worker error");
  });
  worker.on("ready", () => {
    logger.info(
      { queue: VIDEO_TRANSCODE_QUEUE_NAME },
      "Transcoding worker is listening"
    );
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
      logger.error({ err: asError(error) }, "Worker shutdown failed");
      process.exitCode = 1;
    });
  });
  process.once("SIGTERM", () => {
    void shutdown().catch((error: unknown) => {
      logger.error({ err: asError(error) }, "Worker shutdown failed");
      process.exitCode = 1;
    });
  });
}

void startQueueConsumer().catch((error: unknown) => {
  logger.fatal({ err: asError(error) }, "Could not start transcoding worker");
  process.exitCode = 1;
});
