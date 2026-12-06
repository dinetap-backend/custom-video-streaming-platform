import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards
} from "@nestjs/common";
import type { AuthenticatedRequest } from "../auth/jwt-auth.guard";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { CommentDto } from "./dto/comment.dto";
import { CommentsService } from "./comments.service";

@Controller("videos/:videoId/comments")
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) {}

  @Get()
  findAll(@Param("videoId") videoId: string) {
    return this.commentsService.findAll(videoId);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  create(
    @Param("videoId") videoId: string,
    @Body() body: CommentDto,
    @Req() request: AuthenticatedRequest
  ) {
    return this.commentsService.create(videoId, request.user.id, body.content);
  }

  @Patch(":commentId")
  @UseGuards(JwtAuthGuard)
  update(
    @Param("videoId") videoId: string,
    @Param("commentId") commentId: string,
    @Body() body: CommentDto,
    @Req() request: AuthenticatedRequest
  ) {
    return this.commentsService.update(
      videoId,
      commentId,
      request.user.id,
      body.content
    );
  }

  @Delete(":commentId")
  @UseGuards(JwtAuthGuard)
  delete(
    @Param("videoId") videoId: string,
    @Param("commentId") commentId: string,
    @Req() request: AuthenticatedRequest
  ) {
    return this.commentsService.delete(videoId, commentId, request.user.id);
  }
}
