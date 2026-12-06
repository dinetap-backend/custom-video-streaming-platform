export const VIDEO_TRANSCODE_QUEUE_NAME = "video-transcode";
export const VIDEO_TRANSCODE_JOB_NAME = "transcode-video";

export interface TranscodeVideoJob {
  videoId: string;
}

export interface Video {
  id: string;
  title: string;
  description?: string | null;
  playbackUrl?: string | null;
  playbackObjectKey?: string | null;
  thumbnailObjectKey?: string | null;
  sourceContentType?: string | null;
  status: "PROCESSING" | "READY" | "FAILED";
  createdAt: string;
}

export interface User {
  id: string;
  displayName: string;
}
