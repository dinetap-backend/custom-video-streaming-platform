import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import { PrismaClient } from "@video-platform/database";
import { UnrecoverableError } from "bullmq";
import { createWriteStream, createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, extname, join, relative, sep } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const VARIANTS = [
  {
    name: "720p",
    height: 720,
    bitrate: "2800k",
    maxRate: "2996k",
    buffer: "4200k",
    bandwidth: 3_000_000
  },
  {
    name: "1080p",
    height: 1080,
    bitrate: "5000k",
    maxRate: "5350k",
    buffer: "7500k",
    bandwidth: 5_500_000
  }
] as const;

const THUMBNAIL_SIZES = [
  { name: "small", width: 320, height: 180 },
  { name: "medium", width: 640, height: 360 },
  { name: "large", width: 1280, height: 720 }
] as const;

const THUMBNAIL_FRAME_POINTS = [0.1, 0.5, 0.9] as const;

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

async function getVideoDuration(inputPath: string): Promise<number> {
  const result = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      inputPath
    ],
    { encoding: "utf8" }
  );
  if (result.error) {
    throw new Error("Unable to inspect video duration with ffprobe", {
      cause: result.error
    });
  }
  if (result.status !== 0) {
    throw new Error(`Video duration inspection failed: ${result.stderr}`);
  }

  const duration = Number(result.stdout.trim());
  if (Number.isFinite(duration) && duration > 0) {
    return duration;
  }
  return getLastPacketTime(inputPath);
}

// Browser-recorded WebM files usually have no duration in their header.
async function getLastPacketTime(inputPath: string) {
  const child = spawn(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "packet=pts_time",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      inputPath
    ],
    { stdio: ["ignore", "pipe", "ignore"] }
  );
  const exitCode = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  let lastTime = 0;
  const readTimes = (async () => {
    for await (const line of createInterface({ input: child.stdout })) {
      const time = Number(line);
      if (Number.isFinite(time)) {
        lastTime = Math.max(lastTime, time);
      }
    }
  })();
  const [code] = await Promise.all([exitCode, readTimes]);
  if (code !== 0 || lastTime <= 0) {
    throw new Error("The uploaded video has no valid duration");
  }
  return lastTime;
}

function getHlsCodecs(segmentPath: string) {
  const result = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_name,codec_type,profile,level",
      "-of",
      "json",
      segmentPath
    ],
    { encoding: "utf8" }
  );
  if (result.error) {
    throw new Error("Unable to inspect HLS codecs with ffprobe", {
      cause: result.error
    });
  }
  if (result.status !== 0) {
    throw new Error(`HLS codec inspection failed: ${result.stderr}`);
  }

  const probe = JSON.parse(result.stdout) as {
    streams?: Array<{
      codec_name?: string;
      codec_type?: string;
      profile?: string;
      level?: number;
    }>;
  };
  const video = probe.streams?.find(
    (stream) => stream.codec_type === "video" && stream.codec_name === "h264"
  );
  const profile = video?.profile
    ? {
        "Constrained Baseline": "42c0",
        Baseline: "4200",
        Main: "4d00",
        "Constrained High": "64c0",
        High: "6400"
      }[video.profile]
    : undefined;
  if (!video || !profile || typeof video.level !== "number") {
    throw new Error(`Unable to determine HLS video codec for ${segmentPath}`);
  }

  const codecs = [`avc1.${profile}${video.level.toString(16).padStart(2, "0")}`];
  if (probe.streams?.some((stream) => stream.codec_type === "audio")) {
    codecs.push("mp4a.40.2");
  }
  return codecs.join(",");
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

async function generateThumbnailFrames(
  inputPath: string,
  outputDirectory: string
) {
  const duration = await getVideoDuration(inputPath);
  const lastSafeTimestamp = Math.max(0, duration - Math.min(0.05, duration / 2));

  for (const [index, framePoint] of THUMBNAIL_FRAME_POINTS.entries()) {
    const frameDirectory = join(
      outputDirectory,
      `frame-${String(index + 1).padStart(2, "0")}`
    );
    await mkdir(frameDirectory, { recursive: true });

    const timestamp = Math.min(duration * framePoint, lastSafeTimestamp);
    for (const size of THUMBNAIL_SIZES) {
      const thumbnailPath = join(frameDirectory, `${size.name}.jpg`);
      const filter = [
        `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease`,
        `pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2`,
        "setsar=1"
      ].join(",");
      await runFfmpeg(
        [
          "-y",
          "-ss",
          timestamp.toFixed(3),
          "-i",
          inputPath,
          "-frames:v",
          "1",
          "-vf",
          filter,
          "-q:v",
          "3",
          thumbnailPath
        ],
        `thumbnail frame ${index + 1} (${size.name})`
      );
    }
  }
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
  outputBucket: string,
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
      Bucket: outputBucket,
      Key: `${objectPrefix}/${relativePath}`,
      Body: createReadStream(filePath),
      ContentLength: fileStats.size,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000, immutable"
    })
  );
}

export async function transcodeVideo(
  videoId: string,
  prisma: PrismaClient,
  s3: S3Client,
  sourceBucket: string,
  outputBucket = sourceBucket,
  force = false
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
    // Deleted before processing started, so retrying cannot help.
    throw new UnrecoverableError(`Video ${videoId} was not found`);
  }
  if (!video.sourceObjectKey) {
    throw new Error(`Video ${videoId} has no source object`);
  }
  if (video.status === "READY" && !force) {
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
  const thumbnailDirectory = join(outputDirectory, "thumbnails", "auto");

  try {
    await mkdir(outputDirectory, { recursive: true });
    await downloadSource(s3, sourceBucket, video.sourceObjectKey, inputPath);
    await generateThumbnailFrames(inputPath, thumbnailDirectory);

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

    const renditionPlaylists = VARIANTS.map((variant) => {
      const segmentPath = join(
        hlsDirectory,
        variant.name,
        "segment_00000.ts"
      );
      const codecs = getHlsCodecs(segmentPath);
      return [
        `#EXT-X-STREAM-INF:BANDWIDTH=${variant.bandwidth},CODECS="${codecs}"`,
        `${variant.name}/index.m3u8`
      ];
    }).flat();
    const masterPlaylist = [
      "#EXTM3U",
      "#EXT-X-VERSION:3",
      "#EXT-X-INDEPENDENT-SEGMENTS",
      ...renditionPlaylists,
      ""
    ].join("\n");
    await writeFile(join(hlsDirectory, "master.m3u8"), masterPlaylist);

    const outputPrefix = `processed/${video.id}`;
    const outputFiles = await listFiles(outputDirectory);
    for (const filePath of outputFiles) {
      await uploadOutput(s3, outputBucket, outputDirectory, filePath, outputPrefix);
    }

    const updated = await prisma.video.updateMany({
      where: { id: video.id },
      data: {
        status: "READY",
        processingError: null,
        playbackObjectKey: `${outputPrefix}/hls/master.m3u8`,
        thumbnailObjectKey: `${outputPrefix}/thumbnails/auto/frame-01/large.jpg`,
        thumbnailFramesGenerated: true
      }
    });
    if (updated.count === 0) {
      for (const filePath of outputFiles) {
        const relativePath = relative(outputDirectory, filePath)
          .split(sep)
          .join("/");
        await s3.send(
          new DeleteObjectCommand({
            Bucket: outputBucket,
            Key: `${outputPrefix}/${relativePath}`
          })
        );
      }
      throw new UnrecoverableError(
        `Video ${video.id} was deleted while it was being processed`
      );
    }
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}
