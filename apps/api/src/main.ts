import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NextFunction, Request, Response } from "express";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import pino from "pino";
import { PinoLoggerService } from "./common/pino-logger.service";
import { AppModule } from "./modules/app.module";

// Node gives up on each address after 250 ms by default, which is shorter than
// the round trip to a distant storage region and makes requests fail randomly.
setDefaultAutoSelectFamilyAttemptTimeout(2500);

async function bootstrap() {
  const logger = pino({
    level: process.env.LOG_LEVEL ?? "info",
    base: { service: "video-platform-api" }
  });
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(new PinoLoggerService(logger));
  app.use((request: Request, response: Response, next: NextFunction) => {
    const startedAt = process.hrtime.bigint();
    response.on("finish", () => {
      logger.info(
        {
          method: request.method,
          path: request.path,
          statusCode: response.statusCode,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000
        },
        "HTTP request completed"
      );
    });
    next();
  });
  app.enableCors();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true
    })
  );
  await app.listen(Number(process.env.API_PORT) || 3001);
}

void bootstrap();
