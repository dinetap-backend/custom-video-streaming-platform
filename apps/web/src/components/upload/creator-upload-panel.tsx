"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  type AuthResponse,
  type AuthSession,
  clearStoredSession,
  loadStoredSession,
  saveStoredSession
} from "../../lib/auth-session";
import { API_BASE_URL, readApiResponse } from "../../lib/video-api";
import VideoUpload from "./video-upload";
import styles from "./creator-upload-panel.module.css";

type AuthMode = "login" | "register";

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export default function CreatorUploadPanel() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isSessionReady, setIsSessionReady] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  useEffect(() => {
    try {
      setSession(loadStoredSession());
    } catch (error) {
      setAuthError(getErrorMessage(error, "Could not restore your session."));
    } finally {
      setIsSessionReady(true);
    }
  }, []);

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
    setSignOutError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: session.refreshToken })
      });
      await readApiResponse<{ loggedOut: boolean }>(response);
    } catch (error) {
      setSignOutError(getErrorMessage(error, "Could not revoke the session."));
    } finally {
      try {
        clearStoredSession();
        setSession(null);
      } catch (error) {
        setSignOutError(
          getErrorMessage(error, "Could not clear the local session.")
        );
      }
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="creator-upload-title">
      <div className={styles.intro}>
        <p className={styles.eyebrow}>CREATOR STUDIO</p>
        <h2 id="creator-upload-title">Share your video</h2>
        <p>
          Upload an MP4, WebM, or MOV file up to 5 GB. We’ll process it for
          streaming after the upload finishes.
        </p>
      </div>

      {session ? (
        <div className={styles.accountBar}>
          <span>
            Signed in as <strong>{session.user.displayName}</strong>
          </span>
          <button type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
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
              className={styles.authSubmit}
              type="submit"
              disabled={!isSessionReady || isAuthenticating}
            >
              {isAuthenticating
                ? "Please wait..."
                : authMode === "login"
                  ? "Sign in to upload"
                  : "Create account"}
            </button>
          </form>
          {authError && (
            <p className={styles.error} role="alert">
              {authError}
            </p>
          )}
        </div>
      )}

      {signOutError && (
        <p className={styles.error} role="alert">
          {signOutError}
        </p>
      )}
      {session && (
        <VideoUpload
          session={session}
          onSessionChange={setSession}
          darkTheme
        />
      )}
    </section>
  );
}
