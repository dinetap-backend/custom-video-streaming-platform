# Architecture

The platform is organized as a pnpm/Turborepo monorepo:

- **Web (`apps/web`)**: Next.js App Router frontend for browsing and watching
  videos, with upload and player components.
- **API (`apps/api`)**: NestJS service for authentication, video metadata,
  users, comments, and analytics.
- **Worker (`apps/worker`)**: background consumer for video transcoding jobs.
- **Shared types (`packages/shared-types`)**: contracts shared across services.
- **Database (`packages/database`)**: Prisma schema and migrations.
- **UI (`packages/ui`)**: reusable React components.

PostgreSQL stores platform data, Redis/BullMQ handles transcoding jobs, and
video files use an S3-compatible object store. The worker uses FFmpeg to
generate three representative thumbnail frames in 320x180, 640x360, and
1280x720 sizes plus 720p/1080p HLS outputs, then transitions each video from
`PROCESSING` to `READY` (or `FAILED` after retries are exhausted).

Uploads use an S3-compatible private bucket. The API issues a short-lived,
user-scoped presigned PUT URL; after the browser uploads the file directly, the
API verifies its object metadata and saves a video record in `PROCESSING`
status. The transcoding worker can later transition it to `READY` or `FAILED`.
Owners of ready videos can select a generated frame or upload a JPEG, PNG, or
WebP custom image. Custom images are stored in the output bucket and replace
the selected thumbnail key; API responses expose signed or CDN URLs for
thumbnail variants and generated-frame choices.

Public video reads use page/limit pagination. Ready video details include a
playback URL. Without a CDN, the API serves and rewrites HLS playlists, then
redirects media segments to short-lived presigned object-storage URLs.
`API_PUBLIC_URL` configures the externally reachable API origin for that
fallback. The watch page increments an atomic `viewsCount` via an explicit
endpoint and loads up to six recent ready videos as related items.
Video listing accepts an optional search term and uses PostgreSQL full-text
search across titles and descriptions, backed by a GIN expression index.

Likes and dislikes are stored as one reaction per user and video, with public
aggregate counts. Comments are publicly readable and authenticated users can
create, edit, or delete only their own comments. The watch page includes inline
authentication and stores its rotated access/refresh token pair in
tab-scoped session storage.

For Cloudflare R2 delivery, originals remain in the private source bucket and
the worker writes HLS outputs to a separate output bucket. `CDN_BASE_URL`
points playback URLs directly at the output bucket's public custom domain.
Transcoded objects are immutable and receive a one-year cache lifetime; the
output bucket must not contain source uploads.
