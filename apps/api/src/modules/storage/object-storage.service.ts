import {
  BadRequestException,
  ConflictException,
  Injectable,
  OnModuleDestroy
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  HeadObjectCommand,
  type HeadObjectCommandOutput,
  PutObjectCommand,
  S3Client,
  S3ServiceException
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";

const UPLOAD_URL_TTL_SECONDS = 5 * 60;
export const MAX_VIDEO_UPLOAD_BYTES = 5_000_000_000;

const FILE_EXTENSIONS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov"
};

@Injectable()
export class ObjectStorageService implements OnModuleDestroy {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: ConfigService) {
    this.bucket = config.getOrThrow<string>("S3_BUCKET");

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

  onModuleDestroy() {
    this.client.destroy();
  }
}
