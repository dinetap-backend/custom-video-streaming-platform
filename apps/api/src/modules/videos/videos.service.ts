import {
  BadRequestException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import { Prisma } from "@video-platform/database";
import { PrismaService } from "../../common/prisma.service";
import { ObjectStorageService } from "../storage/object-storage.service";
import { VideoTranscodingQueue } from "./video-transcoding-queue.service";

const VIDEO_PUBLIC_SELECT = {
  id: true,
  title: true,
  description: true,
  playbackUrl: true,
  playbackObjectKey: true,
  thumbnailObjectKey: true,
  sourceContentType: true,
  status: true,
  createdAt: true,
  userId: true
} satisfies Prisma.VideoSelect;

@Injectable()
export class VideosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly objectStorage: ObjectStorageService,
    private readonly transcodingQueue: VideoTranscodingQueue
  ) {}

  findAll() {
    return this.prisma.video.findMany({
      select: VIDEO_PUBLIC_SELECT,
      orderBy: { createdAt: "desc" }
    });
  }

  async findOne(id: string) {
    const video = await this.prisma.video.findUnique({
      where: { id },
      select: VIDEO_PUBLIC_SELECT
    });
    if (!video) {
      throw new NotFoundException(`Video ${id} was not found`);
    }

    return video;
  }

  async completeUpload(
    userId: string,
    data: {
      title: string;
      description?: string;
      objectKey: string;
    }
  ) {
    const ownerPrefix = `videos/${userId}/`;
    const fileName = data.objectKey.startsWith(ownerPrefix)
      ? data.objectKey.slice(ownerPrefix.length)
      : "";
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(mp4|webm|mov)$/i.test(
        fileName
      )
    ) {
      throw new BadRequestException("Upload key is invalid for this user");
    }

    const objectMetadata = await this.objectStorage.getVideoObjectMetadata(
      data.objectKey
    );

    const video = await this.prisma.video.upsert({
      where: { sourceObjectKey: data.objectKey },
      create: {
        title: data.title.trim(),
        description: data.description?.trim() || null,
        sourceObjectKey: data.objectKey,
        sourceContentType: objectMetadata.contentType,
        fileSize: BigInt(objectMetadata.contentLength),
        status: "PROCESSING",
        userId
      },
      update: {},
      select: VIDEO_PUBLIC_SELECT
    });

    if (video.status === "PROCESSING") {
      await this.transcodingQueue.enqueue(video.id);
    }

    return video;
  }
}
