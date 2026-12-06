import {
  Controller,
  Get,
  Param,
  Req,
  UseGuards
} from "@nestjs/common";
import type { AuthenticatedRequest } from "../auth/jwt-auth.guard";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { AnalyticsService } from "./analytics.service";

@Controller("analytics")
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get("videos/:videoId")
  @UseGuards(JwtAuthGuard)
  getVideoAnalytics(
    @Param("videoId") videoId: string,
    @Req() request: AuthenticatedRequest
  ) {
    return this.analyticsService.getVideoAnalytics(videoId, request.user.id);
  }
}
