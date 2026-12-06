import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  Req,
  UseGuards
} from "@nestjs/common";
import type { AuthenticatedRequest } from "../auth/jwt-auth.guard";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { SetReactionDto } from "./dto/set-reaction.dto";
import { ReactionsService } from "./reactions.service";

@Controller("videos/:videoId/reactions")
export class ReactionsController {
  constructor(private readonly reactionsService: ReactionsService) {}

  @Get()
  findSummary(@Param("videoId") videoId: string) {
    return this.reactionsService.findSummary(videoId);
  }

  @Get("mine")
  @UseGuards(JwtAuthGuard)
  findMine(
    @Param("videoId") videoId: string,
    @Req() request: AuthenticatedRequest
  ) {
    return this.reactionsService.findMine(videoId, request.user.id);
  }

  @Put()
  @UseGuards(JwtAuthGuard)
  setReaction(
    @Param("videoId") videoId: string,
    @Body() body: SetReactionDto,
    @Req() request: AuthenticatedRequest
  ) {
    return this.reactionsService.setReaction(
      videoId,
      request.user.id,
      body.type
    );
  }

  @Delete()
  @UseGuards(JwtAuthGuard)
  removeReaction(
    @Param("videoId") videoId: string,
    @Req() request: AuthenticatedRequest
  ) {
    return this.reactionsService.removeReaction(videoId, request.user.id);
  }
}
