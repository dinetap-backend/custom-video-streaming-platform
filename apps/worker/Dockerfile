FROM node:20-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*
RUN ffmpeg -hide_banner -encoders 2>&1 | grep -Eq 'libx264|libopenh264'
RUN corepack enable
WORKDIR /workspace

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm install --filter @video-platform/worker... --frozen-lockfile

COPY packages/database/prisma packages/database/prisma
RUN pnpm --filter @video-platform/database db:generate

COPY apps/worker/src apps/worker/src
COPY apps/worker/tsconfig.json apps/worker/tsconfig.json
COPY packages/shared-types/tsconfig.json packages/shared-types/tsconfig.json
COPY packages/shared-types/src packages/shared-types/src
RUN pnpm --filter @video-platform/shared-types build
RUN pnpm --filter @video-platform/worker build

CMD ["node", "apps/worker/dist/queue-consumer.js"]
