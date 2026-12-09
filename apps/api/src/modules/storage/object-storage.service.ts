import {
  BadRequestException,
  ConflictException,
  Injectable,
  OnModuleDestroy
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  GetObjectCommand,
  HeadObjectCommand,
  type HeadObjectCommandOutput,
  PutObjectCommand,
  S3Client,
  S3ServiceException
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { extname } from "node:path";

const UPLOAD_URL_TTL_SECONDS = 5 * 60;
const PLAYBACK_URL_TTL_SECONDS = 5 * 60;
export const MAX_VIDEO_UPLOAD_BYTES = 5_000_000_000;
export const MAX_THUMBNAIL_UPLOAD_BYTES = 5_000_000;

const FILE_EXTENSIONS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov"
};

const THUMBNAIL_FILE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

@Injectable()
export class ObjectStorageService implements OnModuleDestroy {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly playbackBucket: string;

  constructor(config: ConfigService) {
    this.bucket = config.getOrThrow<string>("S3_BUCKET");
    this.playbackBucket =
      config.get<string>("S3_OUTPUT_BUCKET")?.trim() || this.bucket;

    const accessKeyId = config.get<string>("S3_ACCESS_KEY_ID");
    const secretAccessKey = config.get<string>("S3_SECRET_ACCESS_KEY");
    if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
      throw new Error(
        "S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be configured together"
      );
    }

    this.client = new S3Client({
      region: config.get<string>("S3_REGION") ?? "us-east-1",
      endpoint: config.get<string>("S3_ENDPOINT") || undefined,
      forcePathStyle: config.get<string>("S3_FORCE_PATH_STYLE") === "true",
      credentials:
        accessKeyId && secretAccessKey
          ? { accessKeyId, secretAccessKey }
          : undefined
    });
  }

  async createVideoUploadUrl(
    userId: string,
    contentType: string,
    contentLength: number
  ) {
    const extension = FILE_EXTENSIONS[contentType];
    if (!extension) {
      throw new BadRequestException("Unsupported video content type");
    }
    if (
      !Number.isInteger(contentLength) ||
      contentLength < 1 ||
      contentLength > MAX_VIDEO_UPLOAD_BYTES
    ) {
      throw new BadRequestException("Video file size is outside the allowed range");
    }

    const objectKey = `videos/${userId}/${randomUUID()}.${extension}`;
    const uploadUrl = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        ContentType: contentType,
        ContentLength: contentLength
      }),
      { expiresIn: UPLOAD_URL_TTL_SECONDS }
    );

    return {
      uploadUrl,
      objectKey,
      method: "PUT",
      headers: { "Content-Type": contentType },
      contentLength,
      expiresIn: UPLOAD_URL_TTL_SECONDS
    };
  }

  async createThumbnailUploadUrl(
    videoId: string,
    contentType: string,
    contentLength: number
  ) {
    const extension = THUMBNAIL_FILE_EXTENSIONS[contentType];
    if (!extension) {
      throw new BadRequestException("Unsupported thumbnail image type");
    }
    if (
      !Number.isInteger(contentLength) ||
      contentLength < 1 ||
      contentLength > MAX_THUMBNAIL_UPLOAD_BYTES
    ) {
      throw new BadRequestException(
        "Thumbnail file size must be 5 MB or smaller"
      );
    }

    const objectKey = `processed/${videoId}/thumbnails/custom/${randomUUID()}.${extension}`;
    const uploadUrl = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.playbackBucket,
        Key: objectKey,
        ContentType: contentType,
        ContentLength: contentLength,
        CacheControl: "public, max-age=31536000, immutable"
      }),
      { expiresIn: UPLOAD_URL_TTL_SECONDS }
    );

    return {
      uploadUrl,
      objectKey,
      method: "PUT",
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable"
      },
      contentLength,
      expiresIn: UPLOAD_URL_TTL_SECONDS
    };
  }

  async getVideoObjectMetadata(objectKey: string) {
    let object: HeadObjectCommandOutput;
    try {
      object = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: objectKey
        })
      );
    } catch (error) {
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 404
      ) {
        throw new ConflictException("Uploaded file is not available in storage");
      }
      throw error;
    }

    const expectedContentType = Object.keys(FILE_EXTENSIONS).find(
      (contentType) => objectKey.endsWith(`.${FILE_EXTENSIONS[contentType]}`)
    );
    if (
      !expectedContentType ||
      object.ContentType !== expectedContentType ||
      !object.ContentLength ||
      object.ContentLength > MAX_VIDEO_UPLOAD_BYTES
    ) {
      throw new BadRequestException("Uploaded file metadata is invalid");
    }

    return {
      contentType: expectedContentType,
      contentLength: object.ContentLength
    };
  }

  async getThumbnailObjectMetadata(objectKey: string) {
    let object: HeadObjectCommandOutput;
    try {
      object = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.playbackBucket,
          Key: objectKey
        })
      );
    } catch (error) {
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 404
      ) {
        throw new ConflictException(
          "Uploaded thumbnail is not available in storage"
        );
      }
      throw error;
    }

    const extension = extname(objectKey).toLowerCase();
    const expectedContentType = Object.entries(THUMBNAIL_FILE_EXTENSIONS).find(
      ([, candidate]) => extension === `.${candidate}`
    )?.[0];
    if (
      !expectedContentType ||
      object.ContentType !== expectedContentType ||
      !object.ContentLength ||
      object.ContentLength > MAX_THUMBNAIL_UPLOAD_BYTES
    ) {
      throw new BadRequestException("Uploaded thumbnail metadata is invalid");
    }

    return {
      contentType: expectedContentType,
      contentLength: object.ContentLength
    };
  }

  async getPlaybackPlaylist(objectKey: string) {
    const object = await this.client.send(
      new GetObjectCommand({
        Bucket: this.playbackBucket,
        Key: objectKey
      })
    );
    if (!object.Body) {
      throw new Error(`Playback playlist ${objectKey} has no response body`);
    }

    return object.Body.transformToString();
  }

  async getPlaybackSegment(objectKey: string) {
    const object = await this.client.send(
      new GetObjectCommand({
        Bucket: this.playbackBucket,
        Key: objectKey
      })
    );
    if (!object.Body) {
      throw new Error(`Playback segment ${objectKey} has no response body`);
    }

    return {
      body: Buffer.from(await object.Body.transformToByteArray()),
      contentLength: object.ContentLength
    };
  }

  createPlaybackAssetUrl(objectKey: string) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.playbackBucket,
        Key: objectKey
      }),
      { expiresIn: PLAYBACK_URL_TTL_SECONDS }
    );
  }

  onModuleDestroy() {
    this.client.destroy();
  }
}
