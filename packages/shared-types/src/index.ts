export const VIDEO_TRANSCODE_QUEUE_NAME = "video-transcode";
export const VIDEO_TRANSCODE_JOB_NAME = "transcode-video";

export interface TranscodeVideoJob {
  videoId: string;
}

export interface VideoThumbnailOption {
  frame: number;
  smallUrl: string;
  mediumUrl: string;
  largeUrl: string;
}

export interface Video {
  id: string;
  userId: string;
  user: User;
  title: string;
  description?: string | null;
  playbackUrl?: string | null;
  playbackObjectKey?: string | null;
  thumbnailObjectKey?: string | null;
  thumbnailUrl?: string | null;
  thumbnailSmallUrl?: string | null;
  thumbnailMediumUrl?: string | null;
  thumbnailOptions?: VideoThumbnailOption[];
  sourceContentType?: string | null;
  processingError?: string | null;
  viewsCount: number;
  status: "PROCESSING" | "READY" | "FAILED";
  createdAt: string;
}

export type VideoReactionType = "LIKE" | "DISLIKE";

export interface VideoReactionSummary {
  likes: number;
  dislikes: number;
  reaction?: VideoReactionType | null;
}

export interface VideoComment {
  id: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  userId: string;
  user: {
    displayName: string;
  };
}

export interface User {
  id: string;
  displayName: string;
}

export interface UserProfile extends User {
  createdAt: string;
}

export interface PaginatedVideos {
  items: Video[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface VideoAnalyticsSummary {
  videoId: string;
  viewsCount: number;
  watchTimeSeconds: number;
}
