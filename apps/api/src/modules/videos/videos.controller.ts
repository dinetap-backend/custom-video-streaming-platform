import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards
} from "@nestjs/common";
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
import type { AuthenticatedRequest } from "../auth/jwt-auth.guard";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import {
  MAX_VIDEO_UPLOAD_BYTES,
  ObjectStorageService
} from "../storage/object-storage.service";
import { VideosService } from "./videos.service";

class CompleteVideoUploadDto {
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

@Controller("videos")
export class VideosController {
  constructor(
    private readonly videosService: VideosService,
    private readonly objectStorage: ObjectStorageService
  ) {}

  @Get()
  findAll() {
    return this.videosService.findAll();
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.videosService.findOne(id);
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

  @Post("complete-upload")
  @UseGuards(JwtAuthGuard)
  completeUpload(
    @Body() body: CompleteVideoUploadDto,
    @Req() request: AuthenticatedRequest
  ) {
    return this.videosService.completeUpload(request.user.id, body);
  }
}
