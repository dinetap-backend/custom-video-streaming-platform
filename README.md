# Video Streaming Platform

Monorepo starter for a video streaming platform, with a Next.js web app, a
NestJS API, a transcoding worker, and shared packages.

## Requirements

- Node.js 20.12+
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

MinIO no longer publishes its public `minio/minio` and `minio/mc` images. Either
set `MINIO_IMAGE` and `MINIO_MC_IMAGE` to images you trust, or point the `S3_*`
variables at a hosted S3-compatible bucket and start only the database and
Redis:

```sh
docker compose -f infrastructure/docker-compose.yml up -d postgres redis
```

A hosted bucket must allow `PUT`, `GET`, and `HEAD` from the web app's origin in
its CORS rules, because browsers upload to it directly. Keep port 3000 free: if
it is taken, Next.js moves to 3001, which the API needs.

The web app is available at <http://localhost:3000> and the API at
<http://localhost:3001>. Browser API requests use the same-origin `/api` route,
which the web server forwards to `API_INTERNAL_URL` (default
`http://127.0.0.1:3001`). This also allows one temporary tunnel to serve both
the app and API.
The home page lists videos; each video opens `/watch/:id`, with a Video.js
player backed by HLS.js adaptive bitrate streaming, video details, a view
counter, and related videos. In production, set `CDN_BASE_URL` to the media CDN
custom domain to deliver HLS directly from the CDN. Without it, playback uses
the same-origin API proxy and streams media segments through the API.

Set distinct, random values for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`
before starting the API. Generate each with `openssl rand -base64 48`.

The API provides `POST /auth/register`, `POST /auth/login`,
`POST /auth/refresh`, and `POST /auth/logout`. Access tokens are sent as bearer
tokens. The user directory and video creation require authentication; public
profiles, channel video listings, and video details are available without
sign-in. Refresh tokens are rotated and only their hashes are stored in
PostgreSQL.

Watch pages include public like/dislike counts and comments. Authenticated users
can read their reaction with `GET /videos/:id/reactions/mine`, set one with
`PUT /videos/:id/reactions` (`{"type":"LIKE"}` or `{"type":"DISLIKE"}`), or
remove it with `DELETE /videos/:id/reactions`. Comments are listed with
`GET /videos/:id/comments` (up to 100 newest); authenticated users can create
with `POST /videos/:id/comments`, edit with
`PATCH /videos/:id/comments/:commentId`, and delete with
`DELETE /videos/:id/comments/:commentId`. Comment text is limited to 2,000
characters.
The watch page provides inline sign-in and registration, keeps the token pair
in tab-scoped session storage, and refreshes access tokens when needed.

`GET /videos?page=1&limit=20` returns a paginated video list
(`items`, `page`, `limit`, `total`, and `totalPages`); `limit` is capped at
100. Add `q` to search video titles and descriptions using PostgreSQL
full-text search, for example `GET /videos?q=mountain+bike&page=1&limit=20`.
`GET /videos/:id` returns video details and a `playbackUrl` when the video is
ready. With `CDN_BASE_URL`, `playbackUrl` points to the CDN master playlist;
otherwise the API playback endpoint rewrites private HLS playlists and streams
media segments through the same-origin API proxy.
`GET /videos/:id/related` returns up to six recent ready videos, and the watch
page records one view per page visit through `POST /videos/:id/view`.
Public channel pages are available at `/users/:id`; their ready uploads are
paginated at `/users/:id/videos?page=1&limit=20`. Video responses include the
creator's public display name and ID, and watch pages link to the creator's
channel.

The API reuses its BullMQ Redis connection to cache ready video details for
30 seconds and paginated, searched, channel, and related-video lists for 10
seconds. Uploads and thumbnail changes rotate the list-cache generation;
transcoding status changes become visible as the short list TTL expires.
Cached detail view counts can lag by up to 30 seconds; `POST /videos/:id/view`
still returns the current database count.

Local development uses MinIO as S3-compatible object storage. Docker Compose
creates a private source bucket and a separate processed-media bucket, and
configures browser uploads from `http://localhost:3000`. To request an upload URL, send an authenticated
`POST /videos/upload-url` request with `contentType` and `contentLength`, then
`PUT` the raw file to the returned `uploadUrl` with the returned headers.
Finally, send `POST /videos/complete-upload` with the returned `objectKey`, a
title, and an optional description. The API confirms the object exists and
saves its metadata with `status: "PROCESSING"`. URLs expire after five minutes.
The web upload component takes the authenticated access token as a prop. For
S3 or Cloudflare R2, set the corresponding endpoint, bucket, region, and
credentials in `.env`.

The worker extracts three representative video frames and saves small,
medium, and large JPEG variants. Ready-video owners can choose a generated
frame or upload a custom JPEG, PNG, or WebP (up to 5 MB) from the watch page.
Video responses include a selected `thumbnailUrl`, responsive thumbnail URLs,
and generated-frame options on video details. Owners select a generated frame
with `PUT /videos/:id/thumbnail` and `{ "frame": 1 }`; custom uploads use
`POST /videos/:id/thumbnail-upload-url`, followed by the same `PUT` endpoint
with the returned `objectKey`.

### Cloudflare R2 CDN

The Cloudflare setup keeps uploaded originals in a private R2 bucket and places
only transcoded HLS files and thumbnails in a separate, public R2 bucket. This
prevents the public media domain from exposing source uploads. Create both
buckets and an R2 API token with read/write access to them, then set:

```dotenv
S3_ENDPOINT="https://<account-id>.r2.cloudflarestorage.com"
S3_REGION="auto"
S3_FORCE_PATH_STYLE=false
S3_BUCKET="video-source-private"
S3_OUTPUT_BUCKET="video-output-public"
CDN_BASE_URL="https://media.example.com"
```

Attach `media.example.com` as a custom domain to the **output** bucket only and
enable its public custom-domain access. Update the origins in
[`r2-source-cors.json`](./infrastructure/cloudflare/r2-source-cors.json) and
[`r2-output-cors.json`](./infrastructure/cloudflare/r2-output-cors.json) to
your web app domains, then apply each policy to its matching bucket. Configure
a Cloudflare Cache Rule for the media hostname to cache all HLS and segment
objects while respecting their origin `Cache-Control` headers. These output
keys are immutable and are uploaded with a one-year public cache lifetime. The
output bucket CORS policy allows `PUT` for custom thumbnail uploads.

The CDN bucket is intentionally public: anyone with a media URL can watch the
video. For private playback, do not enable a public R2 custom domain; leave
`CDN_BASE_URL` empty and use the API's existing signed-object playback proxy.
If moving an existing deployment to separate buckets, copy or reprocess its
current `processed/` objects into `S3_OUTPUT_BUCKET` before enabling the CDN.

The API queues each completed upload in Redis using BullMQ. The worker runs
FFmpeg to create three thumbnail frames at small/medium/large sizes and
720p/1080p HLS renditions, uploads them under `processed/<video-id>/`, then
changes the video status to `READY`. Failed jobs are retried three times and
then marked `FAILED` with a safe, user-facing processing message. The watch
page displays the failure state and upload guidance. API request logs and
worker lifecycle/transcoding logs use structured Pino JSON; set `LOG_LEVEL` to
control verbosity. Run the worker with `pnpm dev` (FFmpeg must be installed
locally), or use the containerized worker with
`docker compose --profile worker up -d worker`.

The player reports active playback time in batches of at most 30 seconds,
excluding pauses and seeks. Owners can view per-video views and total watch
time on the watch page; `GET /analytics/videos/:videoId` requires the owner's
bearer access token. Watch-time totals are approximate and depend on browser
playback events.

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
