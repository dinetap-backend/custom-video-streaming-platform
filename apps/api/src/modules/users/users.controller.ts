import {
  Controller,
  Delete,
  Get,
  Param,
  Query,
  Req,
  UseGuards
} from "@nestjs/common";
import { Type } from "class-transformer";
import { IsInt, IsOptional, Max, Min } from "class-validator";
import type { AuthenticatedRequest } from "../auth/jwt-auth.guard";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { VideosService } from "../videos/videos.service";
import { UsersService } from "./users.service";

class UserVideosQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

@Controller("users")
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly videosService: VideosService
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  findAll() {
    return this.usersService.findAll();
  }

  @Get(":id/videos")
  async findVideos(
    @Param("id") id: string,
    @Query() query: UserVideosQueryDto
  ) {
    await this.usersService.findOne(id);
    return this.videosService.findByUser(id, query.page, query.limit);
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.usersService.findOne(id);
  }

  @Delete("me")
  @UseGuards(JwtAuthGuard)
  deleteAccount(@Req() request: AuthenticatedRequest) {
    return this.usersService.deleteAccount(request.user.id);
  }
}
