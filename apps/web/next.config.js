const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseEnv } = require("node:util");

// Next.js only reads .env files in this directory, but the monorepo keeps its
// settings in the root .env. Copy just the web settings, not the API secrets.
const rootEnvPath = join(__dirname, "../../.env");
if (existsSync(rootEnvPath)) {
  const rootEnv = parseEnv(readFileSync(rootEnvPath, "utf8"));
  for (const name of ["API_INTERNAL_URL", "NEXT_PUBLIC_API_URL"]) {
    if (process.env[name] === undefined && rootEnv[name]) {
      process.env[name] = rootEnv[name];
    }
  }
}

const apiOrigin = (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:3001")
  .replace(/\/+$/, "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiOrigin}/:path*`
      }
    ];
  }
};

module.exports = nextConfig;
