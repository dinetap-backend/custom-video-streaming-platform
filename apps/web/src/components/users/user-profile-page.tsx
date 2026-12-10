"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import type {
  PaginatedVideos,
  UserProfile,
  Video
} from "@video-platform/shared-types";
import {
  AUTH_SESSION_CHANGE_EVENT,
  type AuthSession,
  clearStoredSession,
  fetchWithAuth,
  loadStoredSession
} from "../../lib/auth-session";
import { API_BASE_URL, readApiResponse } from "../../lib/video-api";
import styles from "./user-profile-page.module.css";

const PAGE_SIZE = 12;

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Member"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(date);
}

function formatViews(viewsCount: number) {
  return `${new Intl.NumberFormat().format(viewsCount)} ${
    viewsCount === 1 ? "view" : "views"
  }`;
}

export default function UserProfilePage({ userId }: { userId: string }) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(true);
  const [videos, setVideos] = useState<Video[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [page, setPage] = useState(1);
  const [videosError, setVideosError] = useState<string | null>(null);
  const [isLoadingVideos, setIsLoadingVideos] = useState(true);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [videoActionError, setVideoActionError] = useState<string | null>(null);
  const [deletingVideoId, setDeletingVideoId] = useState<string | null>(null);
  const [accountActionError, setAccountActionError] = useState<string | null>(
    null
  );
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  useEffect(() => {
    function syncSession() {
      try {
        setSession(loadStoredSession());
        setSessionError(null);
      } catch (error) {
        setSession(null);
        setSessionError(
          error instanceof Error ? error.message : "Could not restore your session."
        );
      }
    }

    syncSession();
    window.addEventListener(AUTH_SESSION_CHANGE_EVENT, syncSession);
    return () =>
      window.removeEventListener(AUTH_SESSION_CHANGE_EVENT, syncSession);
  }, []);

  useEffect(() => {
    const abortController = new AbortController();
    setProfile(null);
    setProfileError(null);
    setIsLoadingProfile(true);

    void fetch(`${API_BASE_URL}/users/${encodeURIComponent(userId)}`, {
      signal: abortController.signal
    })
      .then((response) => readApiResponse<UserProfile>(response))
      .then((result) => setProfile(result))
      .catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          setProfileError(
            error instanceof Error ? error.message : "Could not load this profile."
          );
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          setIsLoadingProfile(false);
        }
      });

    return () => abortController.abort();
  }, [userId]);

  useEffect(() => {
    const abortController = new AbortController();
    setVideos([]);
    setVideosError(null);
    setIsLoadingVideos(true);
    const params = new URLSearchParams({
      page: String(page),
      limit: String(PAGE_SIZE)
    });

    void fetch(
      `${API_BASE_URL}/users/${encodeURIComponent(userId)}/videos?${params.toString()}`,
      { signal: abortController.signal }
    )
      .then((response) => readApiResponse<PaginatedVideos>(response))
      .then((result) => {
        setVideos(result.items);
        setTotal(result.total);
        setTotalPages(result.totalPages);
      })
      .catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          setVideosError(
            error instanceof Error
              ? error.message
              : "Could not load this channel's videos."
          );
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          setIsLoadingVideos(false);
        }
      });

    return () => abortController.abort();
  }, [page, userId]);

  const pageCount = Math.max(totalPages, 1);
  const initials = profile?.displayName.trim().slice(0, 1).toUpperCase() ?? "?";
  const isOwner = session?.user.id === userId;

  async function deleteVideo(video: Video) {
    if (
      !session ||
      !window.confirm(`Delete "${video.title}"? This cannot be undone.`)
    ) {
      return;
    }

    setVideoActionError(null);
    setDeletingVideoId(video.id);
    try {
      const response = await fetchWithAuth(
        `/videos/${encodeURIComponent(video.id)}`,
        { method: "DELETE" },
        session,
        setSession
      );
      await readApiResponse<{ deleted: boolean }>(response);
      const nextTotal = Math.max(0, total - 1);
      setVideos((current) => current.filter((item) => item.id !== video.id));
      setTotal(nextTotal);
      setTotalPages(Math.ceil(nextTotal / PAGE_SIZE));
      if (videos.length === 1 && page > 1) {
        setPage(page - 1);
      }
    } catch (error) {
      setVideoActionError(
        error instanceof Error ? error.message : "Could not delete this video."
      );
    } finally {
      setDeletingVideoId(null);
    }
  }

  async function deleteAccount() {
    if (
      !session ||
      !window.confirm(
        "Permanently delete your account, uploads, comments, and reactions? This cannot be undone."
      )
    ) {
      return;
    }

    setAccountActionError(null);
    setIsDeletingAccount(true);
    try {
      const response = await fetchWithAuth(
        "/users/me",
        { method: "DELETE" },
        session,
        setSession
      );
      await readApiResponse<{ deleted: boolean }>(response);
      clearStoredSession();
      setSession(null);
      window.location.assign("/");
    } catch (error) {
      setAccountActionError(
        error instanceof Error ? error.message : "Could not delete your account."
      );
    } finally {
      setIsDeletingAccount(false);
    }
  }

  return (
    <main className={styles.page}>
      {isLoadingProfile && (
        <p className={styles.notice} role="status">
          Loading profile...
        </p>
      )}
      {profileError && (
        <p className={styles.error} role="alert">
          {profileError}
        </p>
      )}

      {profile && (
        <>
          <section className={styles.profile} aria-labelledby="profile-name">
            <div className={styles.avatar} aria-hidden="true">
              {initials}
            </div>
            <div className={styles.profileText}>
              <p className={styles.eyebrow}>CREATOR CHANNEL</p>
              <h1 id="profile-name">{profile.displayName}</h1>
              <p className={styles.memberSince}>
                Member since {formatDate(profile.createdAt)}
              </p>
            </div>
            {isOwner && (
              <div className={styles.profileActions}>
                <button
                  className={styles.deleteAccountButton}
                  type="button"
                  onClick={() => void deleteAccount()}
                  disabled={isDeletingAccount || deletingVideoId !== null}
                >
                  {isDeletingAccount ? "Deleting account..." : "Delete account"}
                </button>
                {accountActionError && (
                  <p className={styles.error} role="alert">
                    {accountActionError}
                  </p>
                )}
              </div>
            )}
          </section>

          <section className={styles.videosSection} aria-labelledby="videos-title">
            <div className={styles.sectionHeader}>
              <div>
                <p className={styles.eyebrow}>UPLOADED VIDEOS</p>
                <h2 id="videos-title">Uploads</h2>
              </div>
              {!isLoadingVideos && !videosError && (
                <span className={styles.videoCount}>
                  {new Intl.NumberFormat().format(total)}{" "}
                  {total === 1 ? "video" : "videos"}
                </span>
              )}
            </div>

            {videosError && (
              <p className={styles.error} role="alert">
                {videosError}
              </p>
            )}
            {sessionError && isOwner && (
              <p className={styles.error} role="alert">
                {sessionError}
              </p>
            )}
            {videoActionError && (
              <p className={styles.error} role="alert">
                {videoActionError}
              </p>
            )}
            {isLoadingVideos && (
              <p className={styles.notice} role="status">
                Loading videos...
              </p>
            )}
            {!isLoadingVideos && !videosError && videos.length === 0 && (
              <p className={styles.empty}>
                This creator has not uploaded any videos yet.
              </p>
            )}

            {!isLoadingVideos && videos.length > 0 && (
              <>
                <div className={styles.grid}>
                  {videos.map((video) => (
                    <article className={styles.card} key={video.id}>
                      <Link
                        className={styles.cardLink}
                        href={`/watch/${encodeURIComponent(video.id)}`}
                      >
                        <span className={styles.cardArt} aria-hidden="true">
                          {video.thumbnailSmallUrl && (
                            <Image
                              className={styles.thumbnail}
                              src={video.thumbnailSmallUrl}
                              alt=""
                              fill
                              sizes="(max-width: 540px) 100vw, (max-width: 820px) 50vw, 33vw"
                              unoptimized
                            />
                          )}
                          <span className={styles.playIcon}>▶</span>
                        </span>
                        <span className={styles.cardText}>
                          <strong>{video.title}</strong>
                          <span>{formatViews(video.viewsCount)}</span>
                        </span>
                      </Link>
                      {isOwner && (
                        <div className={styles.cardActions}>
                          <button
                            type="button"
                            onClick={() => void deleteVideo(video)}
                            disabled={deletingVideoId !== null}
                          >
                            {deletingVideoId === video.id
                              ? "Deleting..."
                              : "Delete video"}
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>

                <nav className={styles.pagination} aria-label="Video pages">
                  <button
                    type="button"
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                    disabled={isLoadingVideos || page <= 1}
                    aria-label="Previous page"
                  >
                    ←
                  </button>
                  <span>
                    Page {page} of {pageCount}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPage((current) => Math.min(pageCount, current + 1))
                    }
                    disabled={isLoadingVideos || page >= pageCount}
                    aria-label="Next page"
                  >
                    →
                  </button>
                </nav>
              </>
            )}
          </section>
        </>
      )}
    </main>
  );
}
