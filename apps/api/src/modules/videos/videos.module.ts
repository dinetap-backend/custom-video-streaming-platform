import { Module } from "@nestjs/common";
import { ObjectStorageModule } from "../storage/object-storage.module";
import { VideosController } from "./videos.controller";
import { VideosService } from "./videos.service";

@Module({
  imports: [ObjectStorageModule],
  controllers: [VideosController],
  providers: [VideosService]
})
export class VideosModule {}
