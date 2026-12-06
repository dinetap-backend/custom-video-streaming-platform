CREATE TYPE "VideoStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED');

ALTER TABLE "Video"
ADD COLUMN "sourceObjectKey" TEXT,
ADD COLUMN "sourceContentType" TEXT,
ADD COLUMN "fileSize" BIGINT,
ADD COLUMN "status" "VideoStatus" NOT NULL DEFAULT 'PROCESSING';

CREATE UNIQUE INDEX "Video_sourceObjectKey_key" ON "Video"("sourceObjectKey");
