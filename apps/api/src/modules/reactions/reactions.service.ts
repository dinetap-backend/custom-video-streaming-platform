import { Injectable, NotFoundException } from "@nestjs/common";
import type { VideoReactionType } from "@video-platform/database";
import { PrismaService } from "../../common/prisma.service";

@Injectable()
export class ReactionsService {
  constructor(private readonly prisma: PrismaService) {}

  async findSummary(videoId: string) {
    await this.ensureVideoExists(videoId);
    return this.getCounts(videoId);
  }

  async findMine(videoId: string, userId: string) {
    await this.ensureVideoExists(videoId);
    const reaction = await this.prisma.videoReaction.findUnique({
      where: { userId_videoId: { userId, videoId } },
      select: { type: true }
    });
    return { reaction: reaction?.type ?? null };
  }

  async setReaction(
    videoId: string,
    userId: string,
    type: VideoReactionType
  ) {
    await this.ensureVideoExists(videoId);
    await this.prisma.videoReaction.upsert({
      where: { userId_videoId: { userId, videoId } },
      create: { userId, videoId, type },
      update: { type }
    });
    const counts = await this.getCounts(videoId);
    return { ...counts, reaction: type };
  }

  async removeReaction(videoId: string, userId: string) {
    await this.ensureVideoExists(videoId);
    await this.prisma.videoReaction.deleteMany({
      where: { userId, videoId }
    });
    const counts = await this.getCounts(videoId);
    return { ...counts, reaction: null };
  }

  private async getCounts(videoId: string) {
    const [likes, dislikes] = await Promise.all([
      this.prisma.videoReaction.count({ where: { videoId, type: "LIKE" } }),
      this.prisma.videoReaction.count({ where: { videoId, type: "DISLIKE" } })
    ]);
    return { likes, dislikes };
  }

  private async ensureVideoExists(videoId: string) {
    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: { id: true }
    });
    if (!video) {
      throw new NotFoundException(`Video ${videoId} was not found`);
    }
  }
}
