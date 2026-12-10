"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AUTH_SESSION_CHANGE_EVENT,
  loadStoredSession
} from "../lib/auth-session";
import type { AuthSession } from "../lib/auth-session";
import styles from "./site-navigation.module.css";

export default function SiteNavigation() {
  const pathname = usePathname();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  useEffect(() => {
    function syncSession() {
      try {
        setSession(loadStoredSession());
        setSessionError(null);
      } catch (error) {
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

  const profileHref = session
    ? `/users/${encodeURIComponent(session.user.id)}`
    : undefined;

  return (
    <header className={styles.header}>
      <nav className={styles.navigation} aria-label="Main navigation">
        <Link className={styles.brand} href="/#videos">
          FLARE
        </Link>
        <div className={styles.links}>
          <Link
            className={styles.link}
            href="/#videos"
            aria-current={pathname === "/" ? "page" : undefined}
          >
            Videos
          </Link>
          <Link
            className={`${styles.link} ${session ? "" : styles.signIn}`}
            href="/upload"
            aria-current={pathname === "/upload" ? "page" : undefined}
          >
            {session ? "Upload" : "Sign in"}
          </Link>
          {session && profileHref ? (
            <Link
              className={styles.link}
              href={profileHref}
              aria-current={pathname.startsWith("/users/") ? "page" : undefined}
            >
              Profile
            </Link>
          ) : null}
        </div>
      </nav>
      {sessionError && (
        <p className={styles.error} role="alert">
          {sessionError}
        </p>
      )}
    </header>
  );
}
