import type { Logger as PinoLogger } from "pino";
import type { LoggerService } from "@nestjs/common";

export class PinoLoggerService implements LoggerService {
  constructor(private readonly logger: PinoLogger) {}

  log(message: unknown, ...optionalParams: unknown[]) {
    this.write("info", message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]) {
    if (message instanceof Error) {
      const context = optionalParams.at(-1);
      this.logger.error(
        {
          context: typeof context === "string" ? context : undefined,
          err: message
        },
        message.message || message.name
      );
      return;
    }

    const stack =
      optionalParams.length > 1 && typeof optionalParams[0] === "string"
        ? optionalParams[0]
        : undefined;
    const context = optionalParams.at(-1);
    this.logger.error(
      {
        context: typeof context === "string" ? context : undefined,
        stack
      },
      String(message)
    );
  }

  warn(message: unknown, ...optionalParams: unknown[]) {
    this.write("warn", message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]) {
    this.write("debug", message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]) {
    this.write("trace", message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]) {
    this.write("fatal", message, optionalParams);
  }

  private write(
    level: "info" | "warn" | "debug" | "trace" | "fatal",
    message: unknown,
    optionalParams: unknown[]
  ) {
    const context = optionalParams.find(
      (parameter): parameter is string => typeof parameter === "string"
    );
    this.logger[level]({ context }, String(message));
  }
}
