import {
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import { PrismaService } from "../../common/prisma.service";

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getVideoAnalytics(videoId: string, userId: string) {
    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: {
        id: true,
        userId: true,
        viewsCount: true,
        watchTimeSeconds: true
      }
    });
    if (!video) {
      throw new NotFoundException(`Video ${videoId} was not found`);
    }
    if (video.userId !== userId) {
      throw new ForbiddenException("Only the video owner can view analytics");
    }

    return {
      videoId: video.id,
      viewsCount: video.viewsCount,
      watchTimeSeconds: video.watchTimeSeconds
    };
  }
}
