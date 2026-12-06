import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import { Prisma } from "@video-platform/database";
import { PrismaService } from "../../common/prisma.service";

const COMMENT_SELECT = {
  id: true,
  content: true,
  createdAt: true,
  updatedAt: true,
  userId: true,
  user: { select: { displayName: true } }
} satisfies Prisma.CommentSelect;

const MAX_COMMENTS_PER_VIDEO = 100;

@Injectable()
export class CommentsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(videoId: string) {
    await this.ensureVideoExists(videoId);
    return this.prisma.comment.findMany({
      where: { videoId },
      select: COMMENT_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MAX_COMMENTS_PER_VIDEO
    });
  }

  async create(videoId: string, userId: string, content: string) {
    await this.ensureVideoExists(videoId);
    const normalizedContent = content.trim();
    if (!normalizedContent) {
      throw new BadRequestException("Comment content cannot be empty");
    }

    const now = new Date();
    return this.prisma.comment.create({
      data: {
        videoId,
        userId,
        content: normalizedContent,
        createdAt: now,
        updatedAt: now
      },
      select: COMMENT_SELECT
    });
  }

  async update(
    videoId: string,
    commentId: string,
    userId: string,
    content: string
  ) {
    const normalizedContent = content.trim();
    if (!normalizedContent) {
      throw new BadRequestException("Comment content cannot be empty");
    }

    const update = await this.prisma.comment.updateMany({
      where: { id: commentId, videoId, userId },
      data: { content: normalizedContent }
    });
    if (update.count === 0) {
      await this.assertCommentOwner(videoId, commentId, userId);
    }

    const comment = await this.prisma.comment.findUnique({
      where: { id: commentId },
      select: COMMENT_SELECT
    });
    if (!comment) {
      throw new NotFoundException(`Comment ${commentId} was not found`);
    }
    return comment;
  }

  async delete(videoId: string, commentId: string, userId: string) {
    const deletion = await this.prisma.comment.deleteMany({
      where: { id: commentId, videoId, userId }
    });
    if (deletion.count === 0) {
      await this.assertCommentOwner(videoId, commentId, userId);
    }
    return { deleted: true };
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

  private async assertCommentOwner(
    videoId: string,
    commentId: string,
    userId: string
  ) {
    const comment = await this.prisma.comment.findUnique({
      where: { id: commentId },
      select: { userId: true, videoId: true }
    });
    if (!comment) {
      throw new NotFoundException(`Comment ${commentId} was not found`);
    }
    if (comment.videoId !== videoId) {
      throw new NotFoundException(`Comment ${commentId} was not found`);
    }
    if (comment.userId !== userId) {
      throw new ForbiddenException("You can only modify your own comments");
    }
  }
}
