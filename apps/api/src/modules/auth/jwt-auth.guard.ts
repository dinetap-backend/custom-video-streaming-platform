import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import { JWT_AUDIENCE, JWT_ISSUER } from "./jwt-config";

interface AccessTokenClaims {
  sub: string;
  email: string;
  tokenUse: "access";
}

export interface AuthenticatedRequest extends Request {
  user: {
    id: string;
    email: string;
  };
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const [scheme, token, extra] =
      request.headers.authorization?.split(" ") ?? [];

    if (scheme !== "Bearer" || !token || extra) {
      throw new UnauthorizedException("A bearer access token is required");
    }

    let claims: AccessTokenClaims;
    try {
      claims = await this.jwt.verifyAsync<AccessTokenClaims>(token, {
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE
      });
    } catch {
      throw new UnauthorizedException("Access token is invalid or expired");
    }

    if (
      claims.tokenUse !== "access" ||
      typeof claims.sub !== "string" ||
      typeof claims.email !== "string"
    ) {
      throw new UnauthorizedException("Access token is invalid or expired");
    }

    request.user = { id: claims.sub, email: claims.email };
    return true;
  }
}
