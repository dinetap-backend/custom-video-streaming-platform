"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Video } from "@video-platform/shared-types";
import { API_BASE_URL, readApiResponse } from "../../lib/video-api";
import VideoPlayer from "../video-player/video-player";
import VideoSocial from "./video-social";
import styles from "./watch-page.module.css";

interface ViewCountResponse {
  viewsCount: number;
}

interface WatchTimeResponse {
  watchTimeSeconds: number;
}

function formatViews(viewsCount: number) {
  return `${new Intl.NumberFormat().format(viewsCount)} ${
    viewsCount === 1 ? "view" : "views"
  }`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Recently added"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

export default function WatchPage({ videoId }: { videoId: string }) {
  const [video, setVideo] = useState<Video | null>(null);
  const [relatedVideos, setRelatedVideos] = useState<Video[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingRelated, setIsLoadingRelated] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [relatedError, setRelatedError] = useState<string | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [watchTimeError, setWatchTimeError] = useState<string | null>(null);
  const [watchTimeSeconds, setWatchTimeSeconds] = useState<number | null>(null);
  const countedVideoId = useRef<string | null>(null);
  const currentVideoId = useRef(videoId);

  const reportWatchTime = useCallback(
    (seconds: number) => {
      void fetch(
        `${API_BASE_URL}/videos/${encodeURIComponent(videoId)}/watch-time`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ seconds })
        }
      )
        .then((response) => readApiResponse<WatchTimeResponse>(response))
        .then((result) => {
          if (currentVideoId.current === videoId) {
            setWatchTimeSeconds((current) =>
              Math.max(current ?? 0, result.watchTimeSeconds)
            );
            setWatchTimeError(null);
          }
        })
        .catch((error: unknown) => {
          if (currentVideoId.current === videoId) {
            setWatchTimeError(
              error instanceof Error
                ? error.message
                : "Could not record watch time."
            );
          }
        });
    },
    [videoId]
  );

  useEffect(() => {
    const abortController = new AbortController();
    currentVideoId.current = videoId;
    setVideo(null);
    setRelatedVideos([]);
    setIsLoading(true);
    setIsLoadingRelated(true);
    setPageError(null);
    setRelatedError(null);
    setViewError(null);
    setWatchTimeError(null);
    setWatchTimeSeconds(null);

    void fetch(
      `${API_BASE_URL}/videos/${encodeURIComponent(videoId)}/related`,
      { signal: abortController.signal }
    )
      .then((response) => readApiResponse<Video[]>(response))
      .then((result) => setRelatedVideos(result))
      .catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          setRelatedError(
            error instanceof Error
              ? error.message
              : "Could not load related videos."
          );
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          setIsLoadingRelated(false);
        }
      });

    void fetch(`${API_BASE_URL}/videos/${encodeURIComponent(videoId)}`, {
      signal: abortController.signal
    })
      .then((response) => readApiResponse<Video>(response))
      .then(async (result) => {
        if (abortController.signal.aborted) {
          return;
        }
        setVideo(result);
        if (result.status !== "READY" || !result.playbackUrl) {
          return;
        }
        if (countedVideoId.current === videoId) {
          return;
        }

        countedVideoId.current = videoId;
        try {
          const count = await readApiResponse<ViewCountResponse>(
            await fetch(
              `${API_BASE_URL}/videos/${encodeURIComponent(videoId)}/view`,
              {
                method: "POST",
                signal: abortController.signal
              }
            )
          );
          if (!abortController.signal.aborted) {
            setVideo((current) =>
              current?.id === videoId
                ? { ...current, viewsCount: count.viewsCount }
                : current
            );
          }
        } catch (error) {
          if (!abortController.signal.aborted) {
            setViewError(
              error instanceof Error
                ? error.message
                : "Could not record this view."
            );
          }
        }
      })
      .catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          setPageError(
            error instanceof Error ? error.message : "Could not load this video."
          );
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => abortController.abort();
  }, [videoId]);

  return (
    <main className={styles.page}>
      <header className={styles.topbar}>
        <Link className={styles.backLink} href="/">
          <span aria-hidden="true">←</span> All videos
        </Link>
        <span className={styles.brand}>VIDEO PLATFORM</span>
      </header>

      {isLoading && (
        <p className={styles.notice} role="status">
          Loading video...
        </p>
      )}
      {pageError && (
        <p className={styles.error} role="alert">
          {pageError}
        </p>
      )}

      {!isLoading && !pageError && video && (
        <div className={styles.layout}>
          <article className={styles.mainColumn}>
            {video.status === "READY" && video.playbackUrl ? (
              <VideoPlayer
                key={video.id}
                src={video.playbackUrl}
                title={video.title}
                poster={video.thumbnailUrl ?? undefined}
                onWatchTime={reportWatchTime}
              />
            ) : (
              <div className={styles.unavailable}>
                <span aria-hidden="true">
                  {video.status === "FAILED" ? "!" : "◷"}
                </span>
                <strong>
                  {video.status === "FAILED"
                    ? "This video could not be processed."
                    : "This video is still processing."}
                </strong>
                <p>
                  {video.status === "FAILED"
                    ? video.processingError ??
                      "Check that the source is a supported, valid video and upload it again."
                    : "Check back soon to watch it."}
                </p>
              </div>
            )}

            <section className={styles.details}>
              <h1>{video.title}</h1>
              <Link
                className={styles.creatorLink}
                href={`/users/${encodeURIComponent(video.user.id)}`}
              >
                <span className={styles.creatorAvatar} aria-hidden="true">
                  {video.user.displayName.trim().slice(0, 1).toUpperCase()}
                </span>
                <span className={styles.creatorText}>
                  <strong>{video.user.displayName}</strong>
                  <span>View channel</span>
                </span>
              </Link>
              <div className={styles.metadata}>
                <span className={styles.views}>
                  <span aria-hidden="true">◉</span>
                  {formatViews(video.viewsCount)}
                </span>
                <span className={styles.dot} aria-hidden="true">
                  ·
                </span>
                <time dateTime={video.createdAt}>
                  {formatDate(video.createdAt)}
                </time>
              </div>
              {viewError && (
                <p className={styles.viewError} role="status">
                  View count could not be updated: {viewError}
                </p>
              )}
              {watchTimeError && (
                <p className={styles.viewError} role="status">
                  Watch time could not be recorded: {watchTimeError}
                </p>
              )}
              {video.description && (
                <p className={styles.description}>{video.description}</p>
              )}
            </section>
            <VideoSocial
              video={video}
              watchTimeSeconds={watchTimeSeconds}
              onVideoUpdated={(updatedVideo) =>
                setVideo((current) =>
                  current?.id === updatedVideo.id ? updatedVideo : current
                )
              }
            />
          </article>

          <aside className={styles.related} aria-labelledby="related-title">
            <div className={styles.relatedHeader}>
              <p className={styles.eyebrow}>KEEP WATCHING</p>
              <h2 id="related-title">Related videos</h2>
            </div>
            {isLoadingRelated && (
              <p className={styles.notice} role="status">
                Loading related videos...
              </p>
            )}
            {relatedError && (
              <p className={styles.relatedError} role="status">
                {relatedError}
              </p>
            )}
            {!isLoadingRelated &&
              !relatedError &&
              relatedVideos.length === 0 && (
                <p className={styles.empty}>
                  No other ready videos to recommend yet.
                </p>
              )}
            <div className={styles.relatedList}>
              {relatedVideos.map((relatedVideo) => (
                <Link
                  className={styles.relatedCard}
                  href={`/watch/${encodeURIComponent(relatedVideo.id)}`}
                  key={relatedVideo.id}
                >
                  <span className={styles.relatedArt} aria-hidden="true">
                    <span>▶</span>
                  </span>
                  <span className={styles.relatedText}>
                    <strong>{relatedVideo.title}</strong>
                    <span>{formatViews(relatedVideo.viewsCount)}</span>
                  </span>
                </Link>
              ))}
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
