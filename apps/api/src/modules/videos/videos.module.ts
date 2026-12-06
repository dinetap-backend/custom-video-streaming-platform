import { Module } from "@nestjs/common";
import { RedisCacheService } from "../../common/redis-cache.service";
import { AuthModule } from "../auth/auth.module";
import { ObjectStorageModule } from "../storage/object-storage.module";
import { VideosController } from "./videos.controller";
import { VideosService } from "./videos.service";
import { VideoTranscodingQueue } from "./video-transcoding-queue.service";

@Module({
  imports: [AuthModule, ObjectStorageModule],
  controllers: [VideosController],
  providers: [RedisCacheService, VideosService, VideoTranscodingQueue],
  exports: [VideosService]
})
export class VideosModule {}
