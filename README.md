# Video Streaming Platform

Monorepo starter for a video streaming platform, with a Next.js web app, a
NestJS API, a transcoding worker, and shared packages.

## Requirements

- Node.js 20+
- pnpm 9+
- Docker (for local PostgreSQL, Redis, and MinIO)
- FFmpeg with `libx264` or `libopenh264` (for running the worker on the host)

## Getting started

```sh
pnpm install
cp .env.example .env
docker compose -f infrastructure/docker-compose.yml up -d
pnpm --filter @video-platform/database db:generate
pnpm --filter @video-platform/database db:migrate
pnpm dev
```

The web app is available at <http://localhost:3000> and the API at
<http://localhost:3001>.

Set distinct, random values for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`
before starting the API. Generate each with `openssl rand -base64 48`.

The API provides `POST /auth/register`, `POST /auth/login`,
`POST /auth/refresh`, and `POST /auth/logout`. Access tokens are sent as bearer
tokens. User routes and video creation require authentication; video listing
and details are public. Refresh tokens are rotated and only their hashes are
stored in PostgreSQL.

Local development uses MinIO as S3-compatible object storage. Docker Compose
creates a private `video-platform` bucket and configures browser uploads from
`http://localhost:3000`. To request an upload URL, send an authenticated
`POST /videos/upload-url` request with `contentType` and `contentLength`, then
`PUT` the raw file to the returned `uploadUrl` with the returned headers.
Finally, send `POST /videos/complete-upload` with the returned `objectKey`, a
title, and an optional description. The API confirms the object exists and
saves its metadata with `status: "PROCESSING"`. URLs expire after five minutes.
The web upload component takes the authenticated access token as a prop. For
S3 or Cloudflare R2, set the corresponding endpoint, bucket, region, and
credentials in `.env`.

The API queues each completed upload in Redis using BullMQ. The worker runs
FFmpeg to create a thumbnail and 720p/1080p HLS renditions, uploads the HLS
playlists and segments to `processed/<video-id>/`, then changes the video
status to `READY`. Failed jobs are retried three times and then marked `FAILED`.
Run the worker with `pnpm dev` (FFmpeg must be installed locally), or use the
containerized worker with `docker compose --profile worker up -d worker`.

## Workspaces

- `apps/web`: Next.js frontend
- `apps/api`: NestJS HTTP API
- `apps/worker`: video processing worker
- `packages/shared-types`: shared TypeScript contracts
- `packages/database`: Prisma schema and database tooling
- `packages/ui`: shared UI package
- `infrastructure`: local service and deployment configuration
- `docs`: project documentation

## Available commands

- `pnpm dev`: run workspace development tasks
- `pnpm build`: build all workspaces
- `pnpm lint`: lint all workspaces
- `pnpm typecheck`: type-check all workspaces
