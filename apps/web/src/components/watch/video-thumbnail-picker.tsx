"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { Video } from "@video-platform/shared-types";
import type { AuthSession } from "../../lib/auth-session";
import { fetchWithAuth } from "../../lib/auth-session";
import { readApiResponse } from "../../lib/video-api";
import styles from "./video-thumbnail-picker.module.css";

const MAX_THUMBNAIL_BYTES = 5_000_000;
const THUMBNAIL_CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp"
};

interface ThumbnailUploadUrlResponse {
  uploadUrl: string;
  objectKey: string;
  method: "PUT";
  headers: Record<string, string>;
}

interface VideoThumbnailPickerProps {
  video: Video;
  session: AuthSession;
  onSessionChange: (session: AuthSession | null) => void;
  onVideoUpdated: (video: Video) => void;
}

function getImageContentType(file: File) {
  if (Object.values(THUMBNAIL_CONTENT_TYPES).includes(file.type)) {
    return file.type;
  }
  const extension = file.name.split(".").pop()?.toLowerCase();
  return extension ? THUMBNAIL_CONTENT_TYPES[extension] : undefined;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Could not update thumbnail.";
}

export default function VideoThumbnailPicker({
  video,
  session,
  onSessionChange,
  onVideoUpdated
}: VideoThumbnailPickerProps) {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const sessionRef = useRef<AuthSession | null>(session);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }

    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function selectFile(selectedFile: File | undefined) {
    if (!selectedFile) {
      return;
    }
    if (!getImageContentType(selectedFile)) {
      setFile(null);
      setError("Choose a JPEG, PNG, or WebP image.");
      return;
    }
    if (
      selectedFile.size < 1 ||
      selectedFile.size > MAX_THUMBNAIL_BYTES
    ) {
      setFile(null);
      setError("Thumbnail images must be 5 MB or smaller.");
      return;
    }
    setFile(selectedFile);
    setError(null);
    setMessage(null);
  }

  function updateSession(nextSession: AuthSession | null) {
    sessionRef.current = nextSession;
    onSessionChange(nextSession);
  }

  function authenticatedFetch(path: string, init: RequestInit) {
    const currentSession = sessionRef.current;
    if (!currentSession) {
      throw new Error("Sign in again to update the thumbnail.");
    }
    return fetchWithAuth(path, init, currentSession, updateSession);
  }

  async function saveGeneratedFrame(frame: number) {
    setIsSaving(true);
    setError(null);
    setMessage(null);
    try {
      const response = await authenticatedFetch(
        `/videos/${encodeURIComponent(video.id)}/thumbnail`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ frame })
        }
      );
      const updatedVideo = await readApiResponse<Video>(response);
      onVideoUpdated(updatedVideo);
      setMessage(`Generated frame ${frame} selected.`);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsSaving(false);
    }
  }

  async function uploadCustomThumbnail() {
    if (!file) {
      return;
    }

    setIsSaving(true);
    setError(null);
    setMessage(null);
    try {
      const contentType = getImageContentType(file);
      if (!contentType) {
        throw new Error("Choose a JPEG, PNG, or WebP image.");
      }
      const uploadResponse = await authenticatedFetch(
        `/videos/${encodeURIComponent(video.id)}/thumbnail-upload-url`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contentType, contentLength: file.size })
        }
      );
      const upload = await readApiResponse<ThumbnailUploadUrlResponse>(
        uploadResponse
      );

      const storageResponse = await fetch(upload.uploadUrl, {
        method: upload.method,
        headers: upload.headers,
        body: file
      });
      if (!storageResponse.ok) {
        throw new Error(
          `Thumbnail storage upload failed with status ${storageResponse.status}`
        );
      }

      const saveResponse = await authenticatedFetch(
        `/videos/${encodeURIComponent(video.id)}/thumbnail`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ objectKey: upload.objectKey })
        }
      );
      const updatedVideo = await readApiResponse<Video>(saveResponse);
      onVideoUpdated(updatedVideo);
      setFile(null);
      setMessage("Custom thumbnail selected.");
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className={styles.picker} aria-labelledby="thumbnail-picker-title">
      <div className={styles.heading}>
        <div>
          <h3 id="thumbnail-picker-title">Video thumbnail</h3>
          <p>Choose an auto-generated frame or upload your own image.</p>
        </div>
        {video.thumbnailUrl && (
          <Image
            className={styles.currentThumbnail}
            src={video.thumbnailUrl}
            alt="Current video thumbnail"
            width={160}
            height={90}
            unoptimized
          />
        )}
      </div>

      {video.thumbnailOptions && video.thumbnailOptions.length > 0 && (
        <div className={styles.options}>
          {video.thumbnailOptions.map((option) => (
            <button
              className={styles.frameOption}
              key={option.frame}
              type="button"
              aria-pressed={video.thumbnailUrl === option.largeUrl}
              disabled={isSaving}
              onClick={() => void saveGeneratedFrame(option.frame)}
            >
              <Image
                src={option.mediumUrl}
                alt={`Generated frame ${option.frame}`}
                width={320}
                height={180}
                unoptimized
              />
              <span>
                Frame {option.frame}
                {video.thumbnailUrl === option.largeUrl && " · Selected"}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className={styles.customUpload}>
        <label htmlFor={`custom-thumbnail-${video.id}`}>
          Upload custom image
          <input
            id={`custom-thumbnail-${video.id}`}
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            disabled={isSaving}
            onChange={(event) => {
              selectFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </label>
        {previewUrl && (
          <Image
            className={styles.preview}
            src={previewUrl}
            alt="Custom thumbnail preview"
            width={320}
            height={180}
            unoptimized
          />
        )}
        {file && (
          <div className={styles.uploadActions}>
            <span>{file.name}</span>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void uploadCustomThumbnail()}
            >
              {isSaving ? "Uploading..." : "Upload and select"}
            </button>
          </div>
        )}
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className={styles.success} role="status">
          {message}
        </p>
      )}
    </section>
  );
}
