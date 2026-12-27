import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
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
      // The SDK default signs the checksum of an empty body into presigned PUT
      // URLs, which makes storage reject the browser's actual upload.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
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

  async deleteVideoAssets(
    userId: string,
    videoId: string,
    sourceObjectKey: string | null
  ) {
    if (
      sourceObjectKey &&
      !sourceObjectKey.startsWith(`videos/${userId}/`)
    ) {
      throw new Error("Video source object key is outside its owner's storage");
    }

    if (sourceObjectKey) {
      await this.deleteObjects(this.bucket, [sourceObjectKey]);
    }
    await this.deletePrefix(
      this.playbackBucket,
      `processed/${videoId}/`
    );
  }

  async getPlaybackPlaylist(objectKey: string) {
    const object = await this.getPlaybackObject(objectKey);
    if (!object.Body) {
      throw new Error(`Playback playlist ${objectKey} has no response body`);
    }

    return object.Body.transformToString();
  }

  async getPlaybackSegment(objectKey: string) {
    const object = await this.getPlaybackObject(objectKey);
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

  private async getPlaybackObject(objectKey: string) {
    try {
      return await this.client.send(
        new GetObjectCommand({
          Bucket: this.playbackBucket,
          Key: objectKey
        })
      );
    } catch (error) {
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 404
      ) {
        throw new NotFoundException("Playback asset was not found");
      }
      throw error;
    }
  }

  private async deletePrefix(bucket: string, prefix: string) {
    let continuationToken: string | undefined;
    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken
        })
      );
      const keys = (response.Contents ?? []).flatMap((object) =>
        object.Key ? [object.Key] : []
      );
      await this.deleteObjects(bucket, keys);
      if (response.IsTruncated && !response.NextContinuationToken) {
        throw new Error("Object storage returned an incomplete video listing");
      }
      continuationToken = response.NextContinuationToken;
    } while (continuationToken);
  }

  private async deleteObjects(bucket: string, keys: string[]) {
    for (let offset = 0; offset < keys.length; offset += 1000) {
      const response = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: keys.slice(offset, offset + 1000).map((Key) => ({ Key })),
            Quiet: true
          }
        })
      );
      if (response.Errors?.length) {
        throw new Error("Object storage failed to delete some video assets");
      }
    }
  }

  onModuleDestroy() {
    this.client.destroy();
  }
}
