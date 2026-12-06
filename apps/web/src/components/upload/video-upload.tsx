"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Video } from "@video-platform/shared-types";
import styles from "./video-upload.module.css";

const MAX_FILE_SIZE = 5_000_000_000;
const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime"
};
const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

interface UploadUrlResponse {
  uploadUrl: string;
  objectKey: string;
  method: "PUT";
  headers: Record<string, string>;
  contentLength: number;
  expiresIn: number;
}

interface VideoUploadProps {
  accessToken: string;
  apiBaseUrl?: string;
  onUploaded?: (video: Video) => void;
}

type UploadStage = "idle" | "requesting" | "uploading" | "saving" | "done";

async function postJson<T>(
  url: string,
  accessToken: string,
  body: object
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const result: unknown = await response.json().catch(() => undefined);

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    if (result && typeof result === "object" && "message" in result) {
      if (typeof result.message === "string") {
        message = result.message;
      } else if (
        Array.isArray(result.message) &&
        result.message.every((item) => typeof item === "string")
      ) {
        message = result.message.join(", ");
      }
    }
    throw new Error(message);
  }
  if (result === undefined) {
    throw new Error("The API returned an invalid response");
  }

  return result as T;
}

function uploadFile(
  uploadUrl: string,
  file: File,
  headers: Record<string, string>,
  onProgress: (progress: number) => void
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", uploadUrl);
    for (const [name, value] of Object.entries(headers)) {
      request.setRequestHeader(name, value);
    }

    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        resolve();
      } else {
        reject(new Error(`Storage upload failed with status ${request.status}`));
      }
    };
    request.onerror = () => reject(new Error("Could not reach object storage"));
    request.onabort = () => reject(new Error("Upload was cancelled"));
    request.send(file);
  });
}

function getContentType(file: File): string | undefined {
  if (Object.values(CONTENT_TYPE_BY_EXTENSION).includes(file.type)) {
    return file.type;
  }
  const extension = file.name.split(".").pop()?.toLowerCase();
  return extension ? CONTENT_TYPE_BY_EXTENSION[extension] : undefined;
}

function formatFileSize(size: number): string {
  if (size < 1_000_000) {
    return `${(size / 1_000).toFixed(0)} KB`;
  }
  return `${(size / 1_000_000).toFixed(1)} MB`;
}

export default function VideoUpload({
  accessToken,
  apiBaseUrl = API_BASE_URL,
  onUploaded
}: VideoUploadProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [stage, setStage] = useState<UploadStage>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [uploadedVideo, setUploadedVideo] = useState<Video | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const isBusy = stage === "requesting" || stage === "uploading" || stage === "saving";

  function selectFile(selected: File | undefined) {
    if (!selected) {
      return;
    }
    setError(null);
    setUploadedVideo(null);
    setStage("idle");
    setProgress(0);

    if (!getContentType(selected)) {
      setFile(null);
      setTitle("");
      setError("Choose an MP4, WebM, or MOV video.");
      return;
    }
    if (selected.size < 1 || selected.size > MAX_FILE_SIZE) {
      setFile(null);
      setTitle("");
      setError("The video must be 5 GB or smaller.");
      return;
    }

    setFile(selected);
    setTitle(selected.name.replace(/\.[^.]+$/, ""));
  }

  async function submitUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !accessToken || isBusy) {
      return;
    }
    const contentType = getContentType(file);
    if (!contentType) {
      setError("Choose an MP4, WebM, or MOV video.");
      return;
    }

    const apiUrl = apiBaseUrl.replace(/\/+$/, "");
    setError(null);
    setProgress(0);
    setStage("requesting");

    try {
      const upload = await postJson<UploadUrlResponse>(
        `${apiUrl}/videos/upload-url`,
        accessToken,
        { contentType, contentLength: file.size }
      );

      setStage("uploading");
      await uploadFile(upload.uploadUrl, file, upload.headers, setProgress);

      setStage("saving");
      const video = await postJson<Video>(
        `${apiUrl}/videos/complete-upload`,
        accessToken,
        {
          objectKey: upload.objectKey,
          title: title.trim(),
          description: description.trim() || undefined
        }
      );
      setUploadedVideo(video);
      setStage("done");
      onUploaded?.(video);
    } catch (uploadError) {
      setStage("idle");
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "The video upload failed."
      );
    }
  }

  return (
    <section className={styles.card} aria-labelledby="video-upload-title">
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>CREATOR STUDIO</p>
          <h2 id="video-upload-title">Upload a video</h2>
        </div>
        <span className={styles.limit}>Max 5 GB</span>
      </header>

      <form onSubmit={submitUpload}>
        <button
          className={`${styles.dropzone} ${isDragging ? styles.dragging : ""}`}
          type="button"
          disabled={isBusy}
          onClick={() => fileInput.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setIsDragging(false);
            selectFile(event.dataTransfer.files[0]);
          }}
        >
          <span className={styles.uploadIcon} aria-hidden="true">
            ↑
          </span>
          <strong>Drop your video here</strong>
          <span>or browse files · MP4, WebM, MOV</span>
        </button>
        <input
          ref={fileInput}
          className={styles.fileInput}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            selectFile(event.target.files?.[0]);
            event.currentTarget.value = "";
          }}
        />

        {file && (
          <div className={styles.selectedFile}>
            <span className={styles.fileBadge}>VIDEO</span>
            <span className={styles.fileName}>{file.name}</span>
            <span className={styles.fileSize}>{formatFileSize(file.size)}</span>
          </div>
        )}

        <div className={styles.fields}>
          <label>
            Video title
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
              required
              disabled={isBusy}
              placeholder="Give your video a title"
            />
          </label>
          <label>
            Description <span className={styles.optional}>(optional)</span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={5000}
              rows={3}
              disabled={isBusy}
              placeholder="What is this video about?"
            />
          </label>
        </div>

        {isBusy && (
          <div className={styles.progressSection} aria-live="polite">
            <div className={styles.progressText}>
              <span>
                {stage === "requesting" && "Preparing secure upload..."}
                {stage === "uploading" && "Uploading directly to storage..."}
                {stage === "saving" && "Saving video details..."}
              </span>
              {stage === "uploading" && <span>{progress}%</span>}
            </div>
            <progress
              className={styles.progress}
              value={stage === "uploading" ? progress : undefined}
              max={100}
              aria-label="Video upload progress"
            />
          </div>
        )}

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}

        {uploadedVideo && (
          <p className={styles.success} role="status">
            “{uploadedVideo.title}” is uploaded and processing has started.
          </p>
        )}

        {!accessToken && (
          <p className={styles.authNotice}>
            Sign in to your account before uploading a video.
          </p>
        )}

        <button
          className={styles.submit}
          type="submit"
          disabled={!accessToken || !file || !title.trim() || isBusy}
        >
          {isBusy ? "Please wait..." : "Upload video"}
        </button>
      </form>
    </section>
  );
}
