export const JWT_ISSUER = "video-streaming-platform";
export const JWT_AUDIENCE = "video-streaming-platform-api";

export function getJwtSecrets() {
  const accessSecret = process.env.JWT_ACCESS_SECRET;
  const refreshSecret = process.env.JWT_REFRESH_SECRET;

  if (!accessSecret || Buffer.byteLength(accessSecret) < 32) {
    throw new Error("JWT_ACCESS_SECRET must be set to at least 32 bytes");
  }
  if (!refreshSecret || Buffer.byteLength(refreshSecret) < 32) {
    throw new Error("JWT_REFRESH_SECRET must be set to at least 32 bytes");
  }
  if (accessSecret === refreshSecret) {
    throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different");
  }

  return { accessSecret, refreshSecret };
}
