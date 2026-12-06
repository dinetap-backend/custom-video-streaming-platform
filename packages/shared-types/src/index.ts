export interface Video {
  id: string;
  title: string;
  description?: string | null;
  playbackUrl?: string | null;
  sourceContentType?: string | null;
  status: "PROCESSING" | "READY" | "FAILED";
  createdAt: string;
}

export interface User {
  id: string;
  displayName: string;
}
