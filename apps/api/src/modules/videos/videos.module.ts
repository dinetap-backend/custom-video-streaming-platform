import { Module } from "@nestjs/common";
import { ObjectStorageModule } from "../storage/object-storage.module";
import { VideosController } from "./videos.controller";
import { VideosService } from "./videos.service";
import { VideoTranscodingQueue } from "./video-transcoding-queue.service";

@Module({
  imports: [ObjectStorageModule],
  controllers: [VideosController],
  providers: [VideosService, VideoTranscodingQueue]
})
export class VideosModule {}
