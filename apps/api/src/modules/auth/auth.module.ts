import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { getJwtSecrets } from "./jwt-config";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { JwtAuthGuard } from "./jwt-auth.guard";

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => {
        const { accessSecret } = getJwtSecrets();
        return {
          secret: accessSecret,
          signOptions: {
            expiresIn: 15 * 60,
            issuer: "video-streaming-platform",
            audience: "video-streaming-platform-api"
          }
        };
      }
    })
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard],
  exports: [JwtModule, JwtAuthGuard]
})
export class AuthModule {}
