"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  AUTH_SESSION_CHANGE_EVENT,
  loadStoredSession
} from "../lib/auth-session";
import type { AuthSession } from "../lib/auth-session";
import styles from "./site-navigation.module.css";

export default function SiteNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");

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

  useEffect(() => {
    function syncSearch() {
      setSearchTerm(new URLSearchParams(window.location.search).get("q") ?? "");
    }

    syncSearch();
    window.addEventListener("popstate", syncSearch);
    return () => window.removeEventListener("popstate", syncSearch);
  }, [pathname]);

  const profileHref = session
    ? `/users/${encodeURIComponent(session.user.id)}`
    : undefined;

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = searchTerm.trim().slice(0, 200);
    setSearchTerm(query);
    router.push(query ? `/?q=${encodeURIComponent(query)}#videos` : "/#videos");
  }

  function clearSearch() {
    setSearchTerm("");
    router.push("/#videos");
  }

  return (
    <header className={styles.header}>
      <nav className={styles.navigation} aria-label="Main navigation">
        <Link
          className={styles.brand}
          href="/#videos"
          onClick={() => setSearchTerm("")}
        >
          FLARE
        </Link>
        <form className={styles.searchForm} role="search" onSubmit={submitSearch}>
          <label className={styles.visuallyHidden} htmlFor="navigation-search">
            Search video titles and descriptions
          </label>
          <input
            id="navigation-search"
            className={styles.searchInput}
            type="search"
            maxLength={200}
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.currentTarget.value)}
            placeholder="Search videos"
          />
          <button className={styles.searchButton} type="submit">
            Search
          </button>
          {searchTerm && (
            <button
              className={styles.clearSearchButton}
              type="button"
              onClick={clearSearch}
            >
              Clear
            </button>
          )}
        </form>
        <div className={styles.links}>
          <Link
            className={`${styles.link} ${styles.navAction}`}
            href="/#videos"
            onClick={() => setSearchTerm("")}
            aria-current={pathname === "/" ? "page" : undefined}
          >
            Videos
          </Link>
          <Link
            className={`${styles.link} ${session ? "" : styles.navAction}`}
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
