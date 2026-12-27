import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards
} from "@nestjs/common";
import { Transform, Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength
} from "class-validator";
import type { Response } from "express";
import type { AuthenticatedRequest } from "../auth/jwt-auth.guard";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import {
  MAX_VIDEO_UPLOAD_BYTES,
  MAX_THUMBNAIL_UPLOAD_BYTES,
  ObjectStorageService
} from "../storage/object-storage.service";
import { VideosService } from "./videos.service";

class CompleteVideoUploadDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value
  )
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(512)
  objectKey!: string;
}

class CreateUploadUrlDto {
  @IsString()
  @IsIn(["video/mp4", "video/webm", "video/quicktime"])
  contentType!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_UPLOAD_BYTES)
  contentLength!: number;
}

class CreateThumbnailUploadUrlDto {
  @IsString()
  @IsIn(["image/jpeg", "image/png", "image/webp"])
  contentType!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_THUMBNAIL_UPLOAD_BYTES)
  contentLength!: number;
}

class SetVideoThumbnailDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3)
  frame?: number;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  objectKey?: string;
}

class RecordWatchTimeDto {
  @IsInt()
  @Min(1)
  @Max(30)
  seconds!: number;
}

class ListVideosQueryDto {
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

  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}

@Controller("videos")
export class VideosController {
  constructor(
    private readonly videosService: VideosService,
    private readonly objectStorage: ObjectStorageService
  ) {}

  @Get()
  findAll(@Query() query: ListVideosQueryDto) {
    return this.videosService.findAll(query.page, query.limit, query.q);
  }

  @Get(":id/related")
  findRelated(@Param("id") id: string) {
    return this.videosService.findRelated(id);
  }

  @Post(":id/view")
  recordView(@Param("id") id: string) {
    return this.videosService.recordView(id);
  }

  @Post(":id/watch-time")
  recordWatchTime(
    @Param("id") id: string,
    @Body() body: RecordWatchTimeDto
  ) {
    return this.videosService.recordWatchTime(id, body.seconds);
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.videosService.findOne(id);
  }

  @Get(":id/playback")
  async playback(
    @Param("id") id: string,
    @Query("asset") asset: string | undefined,
    @Res() response: Response
  ) {
    const playbackAsset = await this.videosService.getPlaybackAsset(id, asset);
    response.set("Cache-Control", "private, no-store");

    if (playbackAsset.kind === "playlist") {
      return response
        .status(200)
        .type("application/vnd.apple.mpegurl")
        .send(playbackAsset.body);
    }

    if (playbackAsset.contentLength) {
      response.set("Content-Length", String(playbackAsset.contentLength));
    }
    response.set("Accept-Ranges", "bytes");
    return response
      .status(200)
      .type("video/mp2t")
      .send(playbackAsset.body);
  }

  @Get(":id/thumbnail")
  async thumbnail(
    @Param("id") id: string,
    @Query("asset") asset: string | undefined,
    @Res() response: Response
  ) {
    const url = await this.videosService.getThumbnailAssetUrl(id, asset);
    response.set("Cache-Control", "private, no-store");
    return response.redirect(307, url);
  }

  @Post("upload-url")
  @UseGuards(JwtAuthGuard)
  createUploadUrl(
    @Body() body: CreateUploadUrlDto,
    @Req() request: AuthenticatedRequest
  ) {
    return this.objectStorage.createVideoUploadUrl(
      request.user.id,
      body.contentType,
      body.contentLength
    );
  }

  @Post(":id/thumbnail-upload-url")
  @UseGuards(JwtAuthGuard)
  createThumbnailUploadUrl(
    @Param("id") id: string,
    @Body() body: CreateThumbnailUploadUrlDto,
    @Req() request: AuthenticatedRequest
  ) {
    return this.videosService.createThumbnailUploadUrl(
      id,
      request.user.id,
      body.contentType,
      body.contentLength
    );
  }

  @Put(":id/thumbnail")
  @UseGuards(JwtAuthGuard)
  setThumbnail(
    @Param("id") id: string,
    @Body() body: SetVideoThumbnailDto,
    @Req() request: AuthenticatedRequest
  ) {
    return this.videosService.setThumbnail(
      id,
      request.user.id,
      body.frame,
      body.objectKey
    );
  }

  @Post("complete-upload")
  @UseGuards(JwtAuthGuard)
  completeUpload(
    @Body() body: CompleteVideoUploadDto,
    @Req() request: AuthenticatedRequest
  ) {
    return this.videosService.completeUpload(request.user.id, body);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard)
  deleteVideo(
    @Param("id") id: string,
    @Req() request: AuthenticatedRequest
  ) {
    return this.videosService.deleteVideo(id, request.user.id);
  }
}
