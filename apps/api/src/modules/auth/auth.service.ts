import {
  ConflictException,
  Injectable,
  UnauthorizedException
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Prisma, type User } from "@video-platform/database";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../../common/prisma.service";
import { LoginDto } from "./dto/login.dto";
import { RegisterDto } from "./dto/register.dto";
import { getJwtSecrets, JWT_AUDIENCE, JWT_ISSUER } from "./jwt-config";
import { hashPassword, verifyPassword } from "./password";
import { hashToken } from "./token-hash";

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const DUMMY_PASSWORD_HASH = `scrypt$${Buffer.alloc(16).toString("base64url")}$${Buffer.alloc(64).toString("base64url")}`;

interface AccessTokenClaims {
  sub: string;
  email: string;
  tokenUse: "access";
}

interface RefreshTokenClaims {
  sub: string;
  jti: string;
  tokenUse: "refresh";
}

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  refreshTokenHash: string;
  refreshTokenId: string;
  refreshExpiresAt: Date;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService
  ) {}

  async register(input: RegisterDto) {
    const email = input.email.trim().toLowerCase();
    let user: User;

    try {
      user = await this.prisma.user.create({
        data: {
          email,
          passwordHash: await hashPassword(input.password),
          displayName: input.displayName.trim()
        }
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException("An account with this email already exists");
      }
      throw error;
    }

    return this.issueTokenPair(user);
  }

  async login(input: LoginDto) {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email }
    });
    const validPassword = await verifyPassword(
      input.password,
      user?.passwordHash ?? DUMMY_PASSWORD_HASH
    );

    if (!user || !validPassword) {
      throw new UnauthorizedException("Invalid email or password");
    }

    return this.issueTokenPair(user);
  }

  async refresh(token: string) {
    const claims = await this.verifyRefreshToken(token);
    const tokenHash = hashToken(token);
    const storedToken = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true }
    });

    if (
      !storedToken ||
      storedToken.userId !== claims.sub ||
      storedToken.id !== claims.jti ||
      storedToken.revokedAt ||
      storedToken.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException("Refresh token is invalid or expired");
    }

    const tokenPair = await this.createTokenPair(storedToken.user);
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      const revoked = await transaction.refreshToken.updateMany({
        where: {
          id: storedToken.id,
          revokedAt: null,
          expiresAt: { gt: now }
        },
        data: { revokedAt: now }
      });

      if (revoked.count !== 1) {
        throw new UnauthorizedException("Refresh token has already been used");
      }

      await transaction.refreshToken.create({
        data: {
          id: tokenPair.refreshTokenId,
          tokenHash: tokenPair.refreshTokenHash,
          expiresAt: tokenPair.refreshExpiresAt,
          userId: storedToken.userId
        }
      });
    });

    return this.toResponse(storedToken.user, tokenPair);
  }

  async logout(token: string) {
    await this.prisma.refreshToken.updateMany({
      where: {
        tokenHash: hashToken(token),
        revokedAt: null
      },
      data: { revokedAt: new Date() }
    });

    return { loggedOut: true };
  }

  private async verifyRefreshToken(token: string) {
    let claims: RefreshTokenClaims;
    try {
      const { refreshSecret } = getJwtSecrets();
      claims = await this.jwt.verifyAsync<RefreshTokenClaims>(token, {
        secret: refreshSecret,
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE
      });
    } catch {
      throw new UnauthorizedException("Refresh token is invalid or expired");
    }

    if (
      claims.tokenUse !== "refresh" ||
      typeof claims.sub !== "string" ||
      typeof claims.jti !== "string"
    ) {
      throw new UnauthorizedException("Refresh token is invalid or expired");
    }

    return claims;
  }

  private async issueTokenPair(user: User) {
    const tokenPair = await this.createTokenPair(user);
    await this.prisma.refreshToken.create({
      data: {
        id: tokenPair.refreshTokenId,
        tokenHash: tokenPair.refreshTokenHash,
        expiresAt: tokenPair.refreshExpiresAt,
        userId: user.id
      }
    });

    return this.toResponse(user, tokenPair);
  }

  private async createTokenPair(user: User): Promise<TokenPair> {
    const refreshTokenId = randomUUID();
    const refreshExpiresAt = new Date(
      Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000
    );
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync({
        sub: user.id,
        email: user.email,
        tokenUse: "access"
      } satisfies AccessTokenClaims),
      this.jwt.signAsync(
        {
          sub: user.id,
          tokenUse: "refresh"
        },
        {
          secret: getJwtSecrets().refreshSecret,
          expiresIn: REFRESH_TOKEN_TTL_SECONDS,
          jwtid: refreshTokenId,
          issuer: JWT_ISSUER,
          audience: JWT_AUDIENCE
        }
      )
    ]);

    return {
      accessToken,
      refreshToken,
      refreshTokenHash: hashToken(refreshToken),
      refreshTokenId,
      refreshExpiresAt
    };
  }

  private toResponse(user: User, tokenPair: TokenPair) {
    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        createdAt: user.createdAt
      },
      accessToken: tokenPair.accessToken,
      refreshToken: tokenPair.refreshToken,
      tokenType: "Bearer",
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresIn: REFRESH_TOKEN_TTL_SECONDS
    };
  }
}
