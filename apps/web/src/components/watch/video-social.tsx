"use client";

import { useEffect, useState, type FormEvent } from "react";
import type {
  VideoAnalyticsSummary,
  VideoComment,
  VideoReactionSummary,
  VideoReactionType,
  Video
} from "@video-platform/shared-types";
import {
  type AuthResponse,
  type AuthSession,
  clearStoredSession,
  fetchWithAuth,
  loadStoredSession,
  saveStoredSession
} from "../../lib/auth-session";
import { API_BASE_URL, readApiResponse } from "../../lib/video-api";
import VideoThumbnailPicker from "./video-thumbnail-picker";
import styles from "./video-social.module.css";

type AuthMode = "login" | "register";
const EMPTY_REACTIONS: VideoReactionSummary = { likes: 0, dislikes: 0 };

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function formatCommentDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Recently"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short"
      }).format(date);
}

function formatWatchTime(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${remainingSeconds}s`;
  }
  return `${remainingSeconds}s`;
}

interface VideoSocialProps {
  video: Video;
  watchTimeSeconds: number | null;
  onVideoUpdated: (video: Video) => void;
}

export default function VideoSocial({
  video,
  watchTimeSeconds,
  onVideoUpdated
}: VideoSocialProps) {
  const videoId = video.id;
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isSessionReady, setIsSessionReady] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [reactions, setReactions] =
    useState<VideoReactionSummary>(EMPTY_REACTIONS);
  const [myReaction, setMyReaction] = useState<VideoReactionType | null>(null);
  const [comments, setComments] = useState<VideoComment[]>([]);
  const [isLoadingComments, setIsLoadingComments] = useState(true);
  const [reactionError, setReactionError] = useState<string | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [isVoting, setIsVoting] = useState(false);
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [savingCommentId, setSavingCommentId] = useState<string | null>(null);
  const [videoAnalytics, setVideoAnalytics] =
    useState<VideoAnalyticsSummary | null>(null);
  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  useEffect(() => {
    try {
      setSession(loadStoredSession());
    } catch (error) {
      setAuthError(getErrorMessage(error, "Could not restore your session."));
    } finally {
      setIsSessionReady(true);
    }
  }, []);

  useEffect(() => {
    if (!isSessionReady) {
      return;
    }
    if (
      !session ||
      session.user.id !== video.userId ||
      video.status !== "READY"
    ) {
      setVideoAnalytics(null);
      setAnalyticsError(null);
      setIsLoadingAnalytics(false);
      return;
    }

    const abortController = new AbortController();
    setVideoAnalytics(null);
    setAnalyticsError(null);
    setIsLoadingAnalytics(true);
    void fetchWithAuth(
      `/analytics/videos/${encodeURIComponent(videoId)}`,
      { signal: abortController.signal },
      session,
      setSession
    )
      .then((response) => readApiResponse<VideoAnalyticsSummary>(response))
      .then((result) => setVideoAnalytics(result))
      .catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          setAnalyticsError(
            getErrorMessage(error, "Could not load creator analytics.")
          );
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          setIsLoadingAnalytics(false);
        }
      });

    return () => abortController.abort();
  }, [isSessionReady, session, video.status, video.userId, videoId]);

  useEffect(() => {
    const abortController = new AbortController();
    setReactions(EMPTY_REACTIONS);
    setComments([]);
    setIsLoadingComments(true);
    setReactionError(null);
    setCommentError(null);

    void fetch(
      `${API_BASE_URL}/videos/${encodeURIComponent(videoId)}/reactions`,
      { signal: abortController.signal }
    )
      .then((response) => readApiResponse<VideoReactionSummary>(response))
      .then((result) => setReactions(result))
      .catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          setReactionError(
            getErrorMessage(error, "Could not load reaction counts.")
          );
        }
      });

    void fetch(
      `${API_BASE_URL}/videos/${encodeURIComponent(videoId)}/comments`,
      { signal: abortController.signal }
    )
      .then((response) => readApiResponse<VideoComment[]>(response))
      .then((result) => setComments(result))
      .catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          setCommentError(
            getErrorMessage(error, "Could not load comments.")
          );
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          setIsLoadingComments(false);
        }
      });

    return () => abortController.abort();
  }, [videoId]);

  useEffect(() => {
    if (!isSessionReady || !session) {
      setMyReaction(null);
      return;
    }

    const abortController = new AbortController();
    void fetchWithAuth(
      `/videos/${encodeURIComponent(videoId)}/reactions/mine`,
      { signal: abortController.signal },
      session,
      setSession
    )
      .then((response) =>
        readApiResponse<{ reaction: VideoReactionType | null }>(response)
      )
      .then((result) => setMyReaction(result.reaction))
      .catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          setReactionError(
            getErrorMessage(error, "Could not load your reaction.")
          );
        }
      });

    return () => abortController.abort();
  }, [isSessionReady, session, videoId]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError(null);
    setIsAuthenticating(true);
    const form = event.currentTarget;
    const formData = new FormData(form);
    const body = {
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
      ...(authMode === "register"
        ? { displayName: String(formData.get("displayName") ?? "") }
        : {})
    };

    try {
      const response = await fetch(`${API_BASE_URL}/auth/${authMode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const result = await readApiResponse<AuthResponse>(response);
      const nextSession: AuthSession = {
        user: result.user,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken
      };
      saveStoredSession(nextSession);
      setSession(nextSession);
      form.reset();
    } catch (error) {
      setAuthError(getErrorMessage(error, "Could not sign in."));
    } finally {
      setIsAuthenticating(false);
    }
  }

  async function signOut() {
    if (!session) {
      return;
    }
    setAuthError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: session.refreshToken })
      });
      await readApiResponse<{ loggedOut: boolean }>(response);
    } catch (error) {
      setAuthError(getErrorMessage(error, "Could not revoke the session."));
    } finally {
      try {
        clearStoredSession();
        setSession(null);
      } catch (error) {
        setAuthError(getErrorMessage(error, "Could not clear the local session."));
      }
    }
  }

  async function requestWithSession<T>(
    path: string,
    init: RequestInit
  ): Promise<T> {
    if (!session) {
      throw new Error("Sign in to use this feature.");
    }
    return readApiResponse<T>(
      await fetchWithAuth(path, init, session, setSession)
    );
  }

  async function updateReaction(type: VideoReactionType) {
    if (!session) {
      setAuthError("Sign in to like or dislike this video.");
      return;
    }
    setIsVoting(true);
    setReactionError(null);
    try {
      const result = await requestWithSession<VideoReactionSummary>(
        `/videos/${encodeURIComponent(videoId)}/reactions`,
        myReaction === type
          ? { method: "DELETE" }
          : {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type })
            }
      );
      setReactions({ likes: result.likes, dislikes: result.dislikes });
      setMyReaction(result.reaction ?? null);
    } catch (error) {
      setReactionError(getErrorMessage(error, "Could not update your reaction."));
    } finally {
      setIsVoting(false);
    }
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) {
      setAuthError("Sign in to leave a comment.");
      return;
    }
    setIsSubmittingComment(true);
    setCommentError(null);
    try {
      const comment = await requestWithSession<VideoComment>(
        `/videos/${encodeURIComponent(videoId)}/comments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: commentText })
        }
      );
      setComments((current) => [comment, ...current]);
      setCommentText("");
    } catch (error) {
      setCommentError(getErrorMessage(error, "Could not post your comment."));
    } finally {
      setIsSubmittingComment(false);
    }
  }

  async function saveComment(commentId: string) {
    setSavingCommentId(commentId);
    setCommentError(null);
    try {
      const comment = await requestWithSession<VideoComment>(
        `/videos/${encodeURIComponent(videoId)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: editingText })
        }
      );
      setComments((current) =>
        current.map((item) => (item.id === commentId ? comment : item))
      );
      setEditingCommentId(null);
      setEditingText("");
    } catch (error) {
      setCommentError(getErrorMessage(error, "Could not update the comment."));
    } finally {
      setSavingCommentId(null);
    }
  }

  async function deleteComment(commentId: string) {
    setSavingCommentId(commentId);
    setCommentError(null);
    try {
      await requestWithSession<{ deleted: boolean }>(
        `/videos/${encodeURIComponent(videoId)}/comments/${encodeURIComponent(commentId)}`,
        { method: "DELETE" }
      );
      setComments((current) => current.filter((item) => item.id !== commentId));
    } catch (error) {
      setCommentError(getErrorMessage(error, "Could not delete the comment."));
    } finally {
      setSavingCommentId(null);
    }
  }

  return (
    <section className={styles.social} aria-labelledby="community-title">
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>COMMUNITY</p>
          <h2 id="community-title">Reactions &amp; comments</h2>
        </div>
        {session && (
          <button
            className={styles.secondaryButton}
            type="button"
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        )}
      </header>

      {session ? (
        <p className={styles.signedIn}>
          Signed in as <strong>{session.user.displayName}</strong>
        </p>
      ) : (
        <div className={styles.authPanel}>
          <div className={styles.authTabs} aria-label="Account options">
            <button
              type="button"
              aria-pressed={authMode === "login"}
              onClick={() => {
                setAuthMode("login");
                setAuthError(null);
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              aria-pressed={authMode === "register"}
              onClick={() => {
                setAuthMode("register");
                setAuthError(null);
              }}
            >
              Create account
            </button>
          </div>
          <form className={styles.authForm} onSubmit={submitAuth}>
            {authMode === "register" && (
              <label>
                Display name
                <input
                  autoComplete="nickname"
                  name="displayName"
                  maxLength={80}
                  required
                />
              </label>
            )}
            <label>
              Email
              <input
                autoComplete="email"
                name="email"
                type="email"
                maxLength={254}
                required
              />
            </label>
            <label>
              Password
              <input
                autoComplete={
                  authMode === "register" ? "new-password" : "current-password"
                }
                name="password"
                type="password"
                minLength={authMode === "register" ? 12 : 1}
                maxLength={128}
                required
              />
            </label>
            {authMode === "register" && (
              <p className={styles.hint}>Use at least 12 characters.</p>
            )}
            <button
              className={styles.primaryButton}
              type="submit"
              disabled={!isSessionReady || isAuthenticating}
            >
              {isAuthenticating
                ? "Please wait..."
                : authMode === "login"
                  ? "Sign in"
                  : "Create account"}
            </button>
          </form>
        </div>
      )}
      {authError && (
        <p className={styles.error} role="alert">
          {authError}
        </p>
      )}

      {isSessionReady &&
        session?.user.id === video.userId &&
        video.status === "READY" && (
          <section className={styles.analytics} aria-labelledby="analytics-title">
            <header className={styles.analyticsHeader}>
              <div>
                <p className={styles.eyebrow}>CREATOR STUDIO</p>
                <h3 id="analytics-title">Video analytics</h3>
              </div>
              {isLoadingAnalytics && (
                <span className={styles.analyticsLoading} role="status">
                  Loading...
                </span>
              )}
            </header>
            {analyticsError && (
              <p className={styles.error} role="alert">
                {analyticsError}
              </p>
            )}
            {videoAnalytics && !analyticsError && (
              <>
                <div className={styles.analyticsStats}>
                  <div>
                    <span>Views</span>
                    <strong>
                      {new Intl.NumberFormat().format(video.viewsCount)}
                    </strong>
                  </div>
                  <div>
                    <span>Total watch time</span>
                    <strong>
                      {formatWatchTime(
                        watchTimeSeconds ?? videoAnalytics.watchTimeSeconds
                      )}
                    </strong>
                  </div>
                </div>
                <p className={styles.analyticsNote}>
                  Watch time counts active playback, excluding pauses and seeks.
                </p>
              </>
            )}
          </section>
        )}

      {isSessionReady &&
        session?.user.id === video.userId &&
        video.status === "READY" && (
          <VideoThumbnailPicker
            video={video}
            session={session}
            onSessionChange={setSession}
            onVideoUpdated={onVideoUpdated}
          />
        )}

      <div className={styles.reactions} aria-label="Video reactions">
        <button
          className={`${styles.reactionButton} ${
            myReaction === "LIKE" ? styles.selected : ""
          }`}
          type="button"
          aria-pressed={myReaction === "LIKE"}
          disabled={!isSessionReady || !session || isVoting}
          onClick={() => void updateReaction("LIKE")}
        >
          <span aria-hidden="true">▲</span>
          Like <strong>{reactions.likes}</strong>
        </button>
        <button
          className={`${styles.reactionButton} ${
            myReaction === "DISLIKE" ? styles.selected : ""
          }`}
          type="button"
          aria-pressed={myReaction === "DISLIKE"}
          disabled={!isSessionReady || !session || isVoting}
          onClick={() => void updateReaction("DISLIKE")}
        >
          <span aria-hidden="true">▼</span>
          Dislike <strong>{reactions.dislikes}</strong>
        </button>
      </div>
      {reactionError && (
        <p className={styles.error} role="status">
          {reactionError}
        </p>
      )}

      <section className={styles.comments} aria-labelledby="comments-title">
        <h3 id="comments-title">Comments</h3>
        {session ? (
          <form className={styles.commentForm} onSubmit={submitComment}>
            <label className={styles.visuallyHidden} htmlFor="new-comment">
              Write a comment
            </label>
            <textarea
              id="new-comment"
              value={commentText}
              onChange={(event) => setCommentText(event.currentTarget.value)}
              maxLength={2000}
              rows={3}
              placeholder="Share your thoughts..."
              required
            />
            <div className={styles.formFooter}>
              <span>{commentText.length}/2000</span>
              <button
                className={styles.primaryButton}
                type="submit"
                disabled={
                  !isSessionReady ||
                  isSubmittingComment ||
                  commentText.trim().length === 0
                }
              >
                {isSubmittingComment ? "Posting..." : "Post comment"}
              </button>
            </div>
          </form>
        ) : (
          <p className={styles.signInPrompt}>
            Sign in above to post, edit, or delete your comments.
          </p>
        )}
        {commentError && (
          <p className={styles.error} role="status">
            {commentError}
          </p>
        )}
        {isLoadingComments && (
          <p className={styles.notice} role="status">
            Loading comments...
          </p>
        )}
        {!isLoadingComments && comments.length === 0 && !commentError && (
          <p className={styles.notice}>No comments yet.</p>
        )}
        <div className={styles.commentList}>
          {comments.map((comment) => {
            const isOwner = session?.user.id === comment.userId;
            const isEditing = editingCommentId === comment.id;
            const isSaving = savingCommentId === comment.id;
            return (
              <article className={styles.comment} key={comment.id}>
                <div className={styles.commentHeading}>
                  <strong>{comment.user.displayName}</strong>
                  <time dateTime={comment.createdAt}>
                    {formatCommentDate(comment.createdAt)}
                    {comment.updatedAt !== comment.createdAt && " · edited"}
                  </time>
                </div>
                {isEditing ? (
                  <div className={styles.editForm}>
                    <label
                      className={styles.visuallyHidden}
                      htmlFor={`edit-comment-${comment.id}`}
                    >
                      Edit comment
                    </label>
                    <textarea
                      id={`edit-comment-${comment.id}`}
                      value={editingText}
                      onChange={(event) =>
                        setEditingText(event.currentTarget.value)
                      }
                      maxLength={2000}
                      rows={3}
                    />
                    <div className={styles.commentActions}>
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void saveComment(comment.id)}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => {
                          setEditingCommentId(null);
                          setEditingText("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className={styles.commentContent}>{comment.content}</p>
                )}
                {isOwner && !isEditing && (
                  <div className={styles.commentActions}>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => {
                        setEditingCommentId(comment.id);
                        setEditingText(comment.content);
                        setCommentError(null);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void deleteComment(comment.id)}
                    >
                      {isSaving ? "Deleting..." : "Delete"}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </section>
  );
}
