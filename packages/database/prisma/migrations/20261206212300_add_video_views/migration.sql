ALTER TABLE "Video"
ADD COLUMN "viewsCount" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "Video_status_createdAt_idx"
ON "Video"("status", "createdAt");
