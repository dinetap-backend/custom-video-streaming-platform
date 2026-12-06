import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import { PrismaClient } from "@video-platform/database";
import { createWriteStream, createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, extname, join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const VARIANTS = [
  { name: "720p", height: 720, bitrate: "2800k", maxRate: "2996k", buffer: "4200k" },
  { name: "1080p", height: 1080, bitrate: "5000k", maxRate: "5350k", buffer: "7500k" }
] as const;

const CONTENT_TYPES: Record<string, string> = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".jpg": "image/jpeg"
};

function findVideoEncoder() {
  const result = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], {
    encoding: "utf8"
  });
  if (result.error) {
    throw new Error("Unable to inspect FFmpeg encoders", { cause: result.error });
  }
  if (result.status !== 0) {
    throw new Error(`FFmpeg encoder inspection failed: ${result.stderr}`);
  }

  const availableEncoders = `${result.stdout}\n${result.stderr}`;
  if (/\blibx264\b/.test(availableEncoders)) {
    return { name: "libx264", options: ["-preset", "veryfast"] };
  }
  if (/\blibopenh264\b/.test(availableEncoders)) {
    return { name: "libopenh264", options: ["-rc_mode", "bitrate"] };
  }

  throw new Error("FFmpeg must include either libx264 or libopenh264");
}

function runFfmpeg(args: string[], task: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true
    });
    let stderr = "";

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = `${stderr}${chunk}`.slice(-8000);
    });
    child.once("error", (error) => {
      reject(new Error(`Unable to start FFmpeg for ${task}`, { cause: error }));
    });
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `FFmpeg ${task} failed (${signal ?? `exit ${code}`}): ${stderr}`
          )
        );
      }
    });
  });
}

async function downloadSource(
  s3: S3Client,
  bucket: string,
  objectKey: string,
  destination: string
) {
  const result = await s3.send(
    new GetObjectCommand({ Bucket: bucket, Key: objectKey })
  );
  if (!(result.Body instanceof Readable)) {
    throw new Error("Object storage did not return a readable video stream");
  }

  await pipeline(result.Body, createWriteStream(destination));
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path)));
    } else if (entry.isFile()) {
      files.push(path);
    }
  }

  return files;
}

async function uploadOutput(
  s3: S3Client,
  bucket: string,
  outputDirectory: string,
  filePath: string,
  objectPrefix: string
) {
  const extension = extname(filePath).toLowerCase();
  const contentType = CONTENT_TYPES[extension];
  if (!contentType) {
    throw new Error(`Unsupported transcoder output file: ${basename(filePath)}`);
  }

  const fileStats = await stat(filePath);
  const relativePath = relative(outputDirectory, filePath)
    .split(sep)
    .join("/");
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: `${objectPrefix}/${relativePath}`,
      Body: createReadStream(filePath),
      ContentLength: fileStats.size,
      ContentType: contentType
    })
  );
}

export async function transcodeVideo(
  videoId: string,
  prisma: PrismaClient,
  s3: S3Client,
  bucket: string
): Promise<void> {
  const video = await prisma.video.findUnique({
    where: { id: videoId },
    select: {
      id: true,
      sourceObjectKey: true,
      status: true
    }
  });

  if (!video) {
    throw new Error(`Video ${videoId} was not found`);
  }
  if (!video.sourceObjectKey) {
    throw new Error(`Video ${videoId} has no source object`);
  }
  if (video.status === "READY") {
    return;
  }

  const sourceExtension = extname(video.sourceObjectKey).toLowerCase();
  if (![".mp4", ".webm", ".mov"].includes(sourceExtension)) {
    throw new Error(`Video ${videoId} has an unsupported source format`);
  }

  const encoder = findVideoEncoder();
  const workDirectory = await mkdtemp(join(tmpdir(), "video-transcode-"));
  const inputPath = join(workDirectory, `source${sourceExtension}`);
  const outputDirectory = join(workDirectory, "output");
  const hlsDirectory = join(outputDirectory, "hls");
  const thumbnailPath = join(outputDirectory, "thumbnail.jpg");

  try {
    await mkdir(outputDirectory, { recursive: true });
    await downloadSource(s3, bucket, video.sourceObjectKey, inputPath);
    await runFfmpeg(
      [
        "-y",
        "-i",
        inputPath,
        "-frames:v",
        "1",
        "-vf",
        "scale=1280:-2",
        "-q:v",
        "3",
        thumbnailPath
      ],
      "thumbnail generation"
    );

    for (const variant of VARIANTS) {
      const variantDirectory = join(hlsDirectory, variant.name);
      await mkdir(variantDirectory, { recursive: true });
      await runFfmpeg(
        [
          "-y",
          "-i",
          inputPath,
          "-map",
          "0:v:0",
          "-map",
          "0:a:0?",
          "-vf",
          `scale=-2:${variant.height}`,
          "-c:v",
          encoder.name,
          ...encoder.options,
          "-pix_fmt",
          "yuv420p",
          "-b:v",
          variant.bitrate,
          "-maxrate",
          variant.maxRate,
          "-bufsize",
          variant.buffer,
          "-threads",
          "2",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-ac",
          "2",
          "-ar",
          "48000",
          "-force_key_frames",
          "expr:gte(t,n_forced*6)",
          "-hls_time",
          "6",
          "-hls_playlist_type",
          "vod",
          "-hls_flags",
          "independent_segments+temp_file",
          "-hls_segment_filename",
          join(variantDirectory, "segment_%05d.ts"),
          "-f",
          "hls",
          join(variantDirectory, "index.m3u8")
        ],
        `${variant.name} HLS rendition`
      );
    }

    const masterPlaylist = [
      "#EXTM3U",
      "#EXT-X-VERSION:3",
      "#EXT-X-INDEPENDENT-SEGMENTS",
      "#EXT-X-STREAM-INF:BANDWIDTH=3000000",
      "720p/index.m3u8",
      "#EXT-X-STREAM-INF:BANDWIDTH=5500000",
      "1080p/index.m3u8",
      ""
    ].join("\n");
    await writeFile(join(hlsDirectory, "master.m3u8"), masterPlaylist);

    const outputPrefix = `processed/${video.id}`;
    for (const filePath of await listFiles(outputDirectory)) {
      await uploadOutput(s3, bucket, outputDirectory, filePath, outputPrefix);
    }

    await prisma.video.update({
      where: { id: video.id },
      data: {
        status: "READY",
        playbackObjectKey: `${outputPrefix}/hls/master.m3u8`,
        thumbnailObjectKey: `${outputPrefix}/thumbnail.jpg`
      }
    });
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}
