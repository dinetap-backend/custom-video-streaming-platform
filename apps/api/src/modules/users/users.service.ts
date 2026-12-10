import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../common/prisma.service";
import { VideosService } from "../videos/videos.service";

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly videosService: VideosService
  ) {}

  findAll() {
    return this.prisma.user.findMany({
      select: {
        id: true,
        email: true,
        displayName: true,
        createdAt: true
      },
      orderBy: { createdAt: "desc" }
    });
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        displayName: true,
        createdAt: true
      }
    });
    if (!user) {
      throw new NotFoundException(`User ${id} was not found`);
    }

    return user;
  }

  async deleteAccount(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true }
    });
    if (!user) {
      throw new NotFoundException(`User ${userId} was not found`);
    }

    const videos = await this.prisma.video.findMany({
      where: { userId },
      select: { id: true }
    });
    for (const video of videos) {
      await this.videosService.deleteVideo(video.id, userId);
    }

    await this.prisma.user.delete({ where: { id: userId } });
    return { deleted: true };
  }
}
