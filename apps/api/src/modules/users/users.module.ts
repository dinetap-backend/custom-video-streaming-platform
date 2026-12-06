import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { VideosModule } from "../videos/videos.module";
import { UsersController } from "./users.controller";
import { UsersService } from "./users.service";

@Module({
  imports: [AuthModule, VideosModule],
  controllers: [UsersController],
  providers: [UsersService]
})
export class UsersModule {}
