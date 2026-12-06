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
generate a thumbnail and 720p/1080p HLS outputs, then transitions each video
from `PROCESSING` to `READY` (or `FAILED` after retries are exhausted).

Uploads use an S3-compatible private bucket. The API issues a short-lived,
user-scoped presigned PUT URL; after the browser uploads the file directly, the
API verifies its object metadata and saves a video record in `PROCESSING`
status. The transcoding worker can later transition it to `READY` or `FAILED`.
