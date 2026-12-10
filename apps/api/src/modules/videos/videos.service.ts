import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@video-platform/database";
import { PrismaService } from "../../common/prisma.service";
import { RedisCacheService } from "../../common/redis-cache.service";
import { ObjectStorageService } from "../storage/object-storage.service";
import { VideoTranscodingQueue } from "./video-transcoding-queue.service";

const VIDEO_PUBLIC_SELECT = {
  id: true,
  title: true,
  description: true,
  playbackUrl: true,
  playbackObjectKey: true,
  thumbnailObjectKey: true,
  thumbnailFramesGenerated: true,
  sourceContentType: true,
  processingError: true,
  status: true,
  createdAt: true,
  userId: true,
  viewsCount: true,
  user: {
    select: {
      id: true,
      displayName: true
    }
  }
} satisfies Prisma.VideoSelect;

const RELATED_VIDEOS_LIMIT = 6;
const THUMBNAIL_FRAMES = [1, 2, 3] as const;
const THUMBNAIL_SIZES = ["small", "medium", "large"] as const;
const VIDEO_CACHE_PREFIX = "video-platform:cache";
const VIDEO_LIST_GENERATION_KEY = `${VIDEO_CACHE_PREFIX}:videos:list-generation`;
const VIDEO_LIST_CACHE_TTL_SECONDS = 10;
const VIDEO_DETAIL_CACHE_TTL_SECONDS = 30;

@Injectable()
export class VideosService {
  private readonly cdnBaseUrl: URL | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly objectStorage: ObjectStorageService,
    private readonly transcodingQueue: VideoTranscodingQueue,
    private readonly redisCache: RedisCacheService,
    config: ConfigService
  ) {
    const cdnBaseUrl = config.get<string>("CDN_BASE_URL")?.trim();
    if (cdnBaseUrl) {
      this.cdnBaseUrl = new URL(cdnBaseUrl);
      if (
        !["http:", "https:"].includes(this.cdnBaseUrl.protocol) ||
        this.cdnBaseUrl.username ||
        this.cdnBaseUrl.password ||
        this.cdnBaseUrl.search ||
        this.cdnBaseUrl.hash
      ) {
        throw new Error(
          "CDN_BASE_URL must be an http:// or https:// URL without credentials, query, or fragment"
        );
      }

      const sourceBucket = config.getOrThrow<string>("S3_BUCKET");
      const outputBucket =
        config.get<string>("S3_OUTPUT_BUCKET")?.trim() || sourceBucket;
      if (outputBucket === sourceBucket) {
        throw new Error(
          "CDN_BASE_URL requires S3_OUTPUT_BUCKET to be separate from the private S3_BUCKET"
        );
      }
      this.cdnBaseUrl.pathname = `${this.cdnBaseUrl.pathname.replace(/\/+$/, "")}/`;
    } else {
      this.cdnBaseUrl = undefined;
    }
  }

  async findAll(page: number, limit: number, search?: string) {
    const normalizedSearch = search?.trim() ?? "";
    const generation = await this.getVideoListGeneration();
    const queryHash = createHash("sha256")
      .update(JSON.stringify([page, limit, normalizedSearch]))
      .digest("hex");
    const cacheKey = `${VIDEO_CACHE_PREFIX}:videos:list:${generation}:${queryHash}`;

    return this.redisCache.getOrSet(
      cacheKey,
      VIDEO_LIST_CACHE_TTL_SECONDS,
      () =>
        normalizedSearch
          ? this.findSearchResults(page, limit, normalizedSearch)
          : this.findLatestVideos(page, limit)
    );
  }

  private async findLatestVideos(page: number, limit: number) {
    const [total, videos] = await this.prisma.$transaction([
      this.prisma.video.count(),
      this.prisma.video.findMany({
        select: VIDEO_PUBLIC_SELECT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit
      })
    ]);

    return {
      items: videos.map((video) => this.withPlaybackUrl(video)),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    };
  }

  private async findSearchResults(page: number, limit: number, search: string) {
    const searchVector = Prisma.sql`to_tsvector('english', coalesce("title", '') || ' ' || coalesce("description", ''))`;
    const searchQuery = Prisma.sql`plainto_tsquery('english', ${search})`;
    const [matches, totalRows] = await this.prisma.$transaction([
      this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id"
        FROM "Video"
        WHERE ${searchVector} @@ ${searchQuery}
        ORDER BY
          ts_rank(${searchVector}, ${searchQuery}) DESC,
          "createdAt" DESC,
          "id" DESC
        LIMIT ${limit}
        OFFSET ${(page - 1) * limit}
      `),
      this.prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
        SELECT COUNT(*) AS "total"
        FROM "Video"
        WHERE ${searchVector} @@ ${searchQuery}
      `)
    ]);
    const total = Number(totalRows[0]?.total ?? 0n);
    const videoIds = matches.map(({ id }) => id);
    const videos = videoIds.length
      ? await this.prisma.video.findMany({
          where: { id: { in: videoIds } },
          select: VIDEO_PUBLIC_SELECT
        })
      : [];
    const videosById = new Map(videos.map((video) => [video.id, video]));

    return {
      items: videoIds.flatMap((id) => {
        const video = videosById.get(id);
        return video ? [this.withPlaybackUrl(video)] : [];
      }),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    };
  }

  async findOne(id: string) {
    return this.redisCache.getOrSet(
      `${VIDEO_CACHE_PREFIX}:video:${id}`,
      VIDEO_DETAIL_CACHE_TTL_SECONDS,
      async () => {
        const video = await this.prisma.video.findUnique({
          where: { id },
          select: VIDEO_PUBLIC_SELECT
        });
        if (!video) {
          throw new NotFoundException(`Video ${id} was not found`);
        }

        return this.withPlaybackUrl(video, true);
      },
      (video) => video.status === "READY"
    );
  }

  async findByUser(userId: string, page: number, limit: number) {
    const generation = await this.getVideoListGeneration();
    const cacheKey = `${VIDEO_CACHE_PREFIX}:videos:user:${generation}:${userId}:${page}:${limit}`;

    return this.redisCache.getOrSet(
      cacheKey,
      VIDEO_LIST_CACHE_TTL_SECONDS,
      async () => {
        const where = { userId, status: "READY" as const };
        const [total, videos] = await this.prisma.$transaction([
          this.prisma.video.count({ where }),
          this.prisma.video.findMany({
            where,
            select: VIDEO_PUBLIC_SELECT,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: (page - 1) * limit,
            take: limit
          })
        ]);

        return {
          items: videos.map((video) => this.withPlaybackUrl(video)),
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit)
        };
      }
    );
  }

  async findRelated(videoId: string) {
    const generation = await this.getVideoListGeneration();
    const cacheKey = `${VIDEO_CACHE_PREFIX}:videos:related:${generation}:${videoId}`;

    return this.redisCache.getOrSet(
      cacheKey,
      VIDEO_LIST_CACHE_TTL_SECONDS,
      async () => {
        const video = await this.prisma.video.findUnique({
          where: { id: videoId },
          select: { id: true }
        });
        if (!video) {
          throw new NotFoundException(`Video ${videoId} was not found`);
        }

        const relatedVideos = await this.prisma.video.findMany({
          where: {
            id: { not: videoId },
            status: "READY"
          },
          select: VIDEO_PUBLIC_SELECT,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: RELATED_VIDEOS_LIMIT
        });

        return relatedVideos.map((relatedVideo) =>
          this.withPlaybackUrl(relatedVideo)
        );
      }
    );
  }

  async recordView(id: string) {
    const update = await this.prisma.video.updateMany({
      where: { id, status: "READY" },
      data: { viewsCount: { increment: 1 } }
    });
    if (update.count === 0) {
      const video = await this.prisma.video.findUnique({
        where: { id },
        select: { id: true }
      });
      if (!video) {
        throw new NotFoundException(`Video ${id} was not found`);
      }
      throw new ConflictException("Video is not ready to be viewed");
    }

    const video = await this.prisma.video.findUnique({
      where: { id },
      select: { viewsCount: true }
    });
    if (!video) {
      throw new NotFoundException(`Video ${id} was not found`);
    }
    return { viewsCount: video.viewsCount };
  }

  async recordWatchTime(id: string, seconds: number) {
    const update = await this.prisma.video.updateMany({
      where: { id, status: "READY" },
      data: { watchTimeSeconds: { increment: seconds } }
    });
    if (update.count === 0) {
      const video = await this.prisma.video.findUnique({
        where: { id },
        select: { id: true }
      });
      if (!video) {
        throw new NotFoundException(`Video ${id} was not found`);
      }
      throw new ConflictException("Video is not ready for watch-time tracking");
    }

    const video = await this.prisma.video.findUnique({
      where: { id },
      select: { watchTimeSeconds: true }
    });
    if (!video) {
      throw new NotFoundException(`Video ${id} was not found`);
    }
    return { watchTimeSeconds: video.watchTimeSeconds };
  }

  async getPlaybackAsset(videoId: string, asset = "master.m3u8") {
    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: { id: true, status: true, playbackObjectKey: true }
    });
    if (!video) {
      throw new NotFoundException(`Video ${videoId} was not found`);
    }
    if (video.status !== "READY" || !video.playbackObjectKey) {
      throw new ConflictException("Video is not ready for playback");
    }

    const masterKeyPrefix = `processed/${video.id}/hls/`;
    if (
      !video.playbackObjectKey.startsWith(masterKeyPrefix) ||
      !video.playbackObjectKey.endsWith("/master.m3u8")
    ) {
      throw new Error(`Video ${video.id} has an invalid playback object key`);
    }

    const playlistDirectory = video.playbackObjectKey.slice(
      0,
      video.playbackObjectKey.lastIndexOf("/") + 1
    );
    this.validatePlaybackAsset(asset);
    const objectKey = `${playlistDirectory}${asset}`;

    if (asset.endsWith(".m3u8")) {
      const playlist = await this.objectStorage.getPlaybackPlaylist(objectKey);
      return {
        kind: "playlist" as const,
        body: this.rewritePlaylist(video.id, asset, playlist)
      };
    }

    if (!asset.endsWith(".ts")) {
      throw new BadRequestException("Unsupported playback asset");
    }

    return {
      kind: "segment" as const,
      ...await this.objectStorage.getPlaybackSegment(objectKey)
    };
  }

  async getThumbnailAssetUrl(videoId: string, asset?: string) {
    if (!asset) {
      throw new BadRequestException("A thumbnail asset is required");
    }

    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: {
        status: true,
        thumbnailObjectKey: true,
        thumbnailFramesGenerated: true
      }
    });
    if (!video) {
      throw new NotFoundException(`Video ${videoId} was not found`);
    }
    if (video.status !== "READY") {
      throw new ConflictException("Video is not ready for thumbnails");
    }

    const isGeneratedFrame =
      video.thumbnailFramesGenerated &&
      this.isAutoThumbnailKey(videoId, asset);
    const isCurrentCustomThumbnail =
      video.thumbnailObjectKey === asset &&
      this.isCustomThumbnailKey(videoId, asset);
    const isLegacyThumbnail =
      video.thumbnailObjectKey === asset &&
      asset === `processed/${videoId}/thumbnail.jpg`;
    if (!isGeneratedFrame && !isCurrentCustomThumbnail && !isLegacyThumbnail) {
      throw new NotFoundException("Thumbnail was not found");
    }

    return this.cdnBaseUrl
      ? this.createCdnAssetUrl(asset)
      : this.objectStorage.createPlaybackAssetUrl(asset);
  }

  async createThumbnailUploadUrl(
    videoId: string,
    userId: string,
    contentType: string,
    contentLength: number
  ) {
    await this.getOwnedReadyVideo(videoId, userId);
    return this.objectStorage.createThumbnailUploadUrl(
      videoId,
      contentType,
      contentLength
    );
  }

  async setThumbnail(
    videoId: string,
    userId: string,
    frame?: number,
    objectKey?: string
  ) {
    const video = await this.getOwnedReadyVideo(videoId, userId);
    let thumbnailObjectKey: string;

    if (frame !== undefined && objectKey === undefined) {
      const selectedFrame = THUMBNAIL_FRAMES.find(
        (candidate) => candidate === frame
      );
      if (
        !video.thumbnailFramesGenerated ||
        selectedFrame === undefined
      ) {
        throw new BadRequestException("Thumbnail frame is not available");
      }
      thumbnailObjectKey = this.autoThumbnailKey(
        videoId,
        selectedFrame,
        "large"
      );
    } else if (frame === undefined && objectKey !== undefined) {
      if (!this.isCustomThumbnailKey(videoId, objectKey)) {
        throw new BadRequestException("Custom thumbnail key is invalid");
      }
      await this.objectStorage.getThumbnailObjectMetadata(objectKey);
      thumbnailObjectKey = objectKey;
    } else {
      throw new BadRequestException(
        "Choose one generated frame or provide a custom thumbnail"
      );
    }

    const updatedVideo = await this.prisma.video.update({
      where: { id: videoId },
      data: { thumbnailObjectKey },
      select: VIDEO_PUBLIC_SELECT
    });
    await this.redisCache.delete(
      `${VIDEO_CACHE_PREFIX}:video:${videoId}`
    );
    await this.invalidateVideoLists();
    return this.withPlaybackUrl(updatedVideo, true);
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
    await this.invalidateVideoLists();

    if (video.status === "PROCESSING") {
      await this.transcodingQueue.enqueue(video.id);
    }

    return this.withPlaybackUrl(video);
  }

  async deleteVideo(videoId: string, userId: string) {
    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: {
        id: true,
        userId: true,
        sourceObjectKey: true
      }
    });
    if (!video) {
      throw new NotFoundException(`Video ${videoId} was not found`);
    }
    if (video.userId !== userId) {
      throw new ForbiddenException("You can only delete your own videos");
    }

    await this.objectStorage.deleteVideoAssets(
      userId,
      videoId,
      video.sourceObjectKey
    );
    await this.prisma.video.delete({ where: { id: videoId } });
    await this.redisCache.delete(
      `${VIDEO_CACHE_PREFIX}:video:${videoId}`
    );
    await this.invalidateVideoLists();

    return { deleted: true };
  }

  private withPlaybackUrl<
    T extends {
      id: string;
      status: "PROCESSING" | "READY" | "FAILED";
      playbackObjectKey: string | null;
      thumbnailObjectKey: string | null;
      thumbnailFramesGenerated: boolean;
    }
  >(video: T, includeThumbnailOptions = false) {
    const { thumbnailFramesGenerated, ...publicVideo } = video;
    const responsiveThumbnailUrls = video.thumbnailObjectKey
      ? this.getResponsiveThumbnailUrls(video.id, video.thumbnailObjectKey)
      : { small: null, medium: null, large: null };
    const thumbnailOptions =
      includeThumbnailOptions &&
      video.status === "READY" &&
      thumbnailFramesGenerated
        ? THUMBNAIL_FRAMES.map((frame) => ({
            frame,
            smallUrl: this.createThumbnailUrl(
              video.id,
              this.autoThumbnailKey(video.id, frame, "small")
            ),
            mediumUrl: this.createThumbnailUrl(
              video.id,
              this.autoThumbnailKey(video.id, frame, "medium")
            ),
            largeUrl: this.createThumbnailUrl(
              video.id,
              this.autoThumbnailKey(video.id, frame, "large")
            )
          }))
        : [];
    return {
      ...publicVideo,
      playbackUrl:
        video.status === "READY" && video.playbackObjectKey
          ? this.createPlaybackUrl(video.id, video.playbackObjectKey)
          : null,
      thumbnailUrl: video.thumbnailObjectKey
        ? this.createThumbnailUrl(video.id, video.thumbnailObjectKey)
        : null,
      thumbnailSmallUrl: responsiveThumbnailUrls.small,
      thumbnailMediumUrl: responsiveThumbnailUrls.medium,
      thumbnailOptions
    };
  }

  private async getVideoListGeneration() {
    const existing = await this.redisCache.get<string>(
      VIDEO_LIST_GENERATION_KEY
    );
    if (existing !== undefined) {
      return existing;
    }

    const generation = randomUUID();
    await this.redisCache.set(VIDEO_LIST_GENERATION_KEY, generation);
    return generation;
  }

  private async invalidateVideoLists() {
    await this.redisCache.set(VIDEO_LIST_GENERATION_KEY, randomUUID());
  }

  private getResponsiveThumbnailUrls(videoId: string, objectKey: string) {
    const selectedFrame = THUMBNAIL_FRAMES.find(
      (frame) => this.autoThumbnailKey(videoId, frame, "large") === objectKey
    );
    if (selectedFrame === undefined) {
      const url = this.createThumbnailUrl(videoId, objectKey);
      return { small: url, medium: url, large: url };
    }

    return {
      small: this.createThumbnailUrl(
        videoId,
        this.autoThumbnailKey(videoId, selectedFrame, "small")
      ),
      medium: this.createThumbnailUrl(
        videoId,
        this.autoThumbnailKey(videoId, selectedFrame, "medium")
      ),
      large: this.createThumbnailUrl(
        videoId,
        this.autoThumbnailKey(videoId, selectedFrame, "large")
      )
    };
  }

  private autoThumbnailKey(
    videoId: string,
    frame: number,
    size: (typeof THUMBNAIL_SIZES)[number]
  ) {
    return `processed/${videoId}/thumbnails/auto/frame-${String(frame).padStart(2, "0")}/${size}.jpg`;
  }

  private isAutoThumbnailKey(videoId: string, objectKey: string) {
    return THUMBNAIL_FRAMES.some((frame) =>
      THUMBNAIL_SIZES.some(
        (size) => this.autoThumbnailKey(videoId, frame, size) === objectKey
      )
    );
  }

  private isCustomThumbnailKey(videoId: string, objectKey: string) {
    const prefix = `processed/${videoId}/thumbnails/custom/`;
    return (
      objectKey.startsWith(prefix) &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i.test(
        objectKey.slice(prefix.length)
      )
    );
  }

  private createThumbnailUrl(videoId: string, objectKey: string) {
    if (this.cdnBaseUrl) {
      return this.createCdnAssetUrl(objectKey);
    }

    const query = new URLSearchParams({ asset: objectKey });
    return `/api/videos/${encodeURIComponent(videoId)}/thumbnail?${query}`;
  }

  private createCdnAssetUrl(objectKey: string) {
    if (!this.cdnBaseUrl) {
      throw new Error("CDN_BASE_URL is not configured");
    }
    const encodedKey = objectKey
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    return new URL(encodedKey, this.cdnBaseUrl).toString();
  }

  private async getOwnedReadyVideo(videoId: string, userId: string) {
    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: {
        id: true,
        userId: true,
        status: true,
        thumbnailFramesGenerated: true
      }
    });
    if (!video) {
      throw new NotFoundException(`Video ${videoId} was not found`);
    }
    if (video.userId !== userId) {
      throw new ForbiddenException("You can only change your own video thumbnail");
    }
    if (video.status !== "READY") {
      throw new ConflictException("Video is not ready for thumbnails");
    }
    return video;
  }

  private createPlaybackUrl(videoId: string, objectKey: string) {
    if (this.cdnBaseUrl) {
      if (
        !objectKey.startsWith(`processed/${videoId}/hls/`) ||
        !objectKey.endsWith("/master.m3u8")
      ) {
        throw new Error(`Video ${videoId} has an invalid playback object key`);
      }
      const encodedKey = objectKey
        .split("/")
        .map((part) => encodeURIComponent(part))
        .join("/");
      return new URL(encodedKey, this.cdnBaseUrl).toString();
    }

    const query = new URLSearchParams({ asset: "master.m3u8" });
    return `/api/videos/${encodeURIComponent(videoId)}/playback?${query}`;
  }

  private rewritePlaylist(videoId: string, asset: string, playlist: string) {
    const assetDirectory = asset.includes("/")
      ? asset.slice(0, asset.lastIndexOf("/") + 1)
      : "";
    const createAssetUrl = (uri: string) => {
      const childAsset = `${assetDirectory}${uri}`;
      this.validatePlaybackAsset(childAsset);
      const query = new URLSearchParams({ asset: childAsset });
      return `/api/videos/${encodeURIComponent(videoId)}/playback?${query}`;
    };

    return playlist
      .split(/\r?\n/)
      .map((line) => {
        if (!line || line.startsWith("#")) {
          return line.replace(
            /URI="([^"]+)"/g,
            (_match, uri: string) => `URI="${createAssetUrl(uri)}"`
          );
        }
        return createAssetUrl(line);
      })
      .join("\n");
  }

  private validatePlaybackAsset(asset: string) {
    if (
      asset.length > 512 ||
      !/^[A-Za-z0-9._/-]+$/.test(asset) ||
      asset.startsWith("/") ||
      asset.split("/").some((part) => !part || part === "." || part === "..")
    ) {
      throw new BadRequestException("Playback asset path is invalid");
    }
  }
}
