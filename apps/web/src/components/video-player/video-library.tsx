"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import type { FormEvent } from "react";
import type {
  PaginatedVideos,
  Video
} from "@video-platform/shared-types";
import { API_BASE_URL, readApiResponse } from "../../lib/video-api";
import styles from "./video-library.module.css";

const PAGE_SIZE = 12;

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Recently added"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

export default function VideoLibrary() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [searchTerm, setSearchTerm] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  useEffect(() => {
    const abortController = new AbortController();
    setIsLoading(true);
    setListError(null);
    const params = new URLSearchParams({
      page: String(page),
      limit: String(PAGE_SIZE)
    });
    if (activeSearch) {
      params.set("q", activeSearch);
    }

    void fetch(
      `${API_BASE_URL}/videos?${params.toString()}`,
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
          setListError(
            error instanceof Error ? error.message : "Could not load videos."
          );
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => abortController.abort();
  }, [activeSearch, page]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setActiveSearch(searchTerm.trim());
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>YOUR VIDEO DESTINATION</p>
          <h1>Discover videos</h1>
          <p className={styles.intro}>
            Find something to watch from the latest videos.
          </p>
        </div>
        <span className={styles.libraryCount}>
          {isLoading
            ? "Loading library"
            : activeSearch
              ? `${new Intl.NumberFormat().format(total)} ${
                  total === 1 ? "result" : "results"
                }`
              : `${videos.length} on this page`}
        </span>
      </header>

      <form className={styles.searchForm} role="search" onSubmit={submitSearch}>
        <label className={styles.searchLabel} htmlFor="video-search">
          Search video titles and descriptions
        </label>
        <div className={styles.searchControls}>
          <input
            id="video-search"
            className={styles.searchInput}
            type="search"
            maxLength={200}
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.currentTarget.value)}
            placeholder="Try a title or keyword"
          />
          <button className={styles.searchButton} type="submit">
            Search
          </button>
          {(searchTerm || activeSearch) && (
            <button
              className={styles.clearSearchButton}
              type="button"
              onClick={() => {
                setSearchTerm("");
                setActiveSearch("");
                setPage(1);
              }}
            >
              Clear
            </button>
          )}
        </div>
      </form>

      <section
        id="videos"
        className={styles.library}
        aria-labelledby="library-title"
      >
        <div className={styles.sectionHeader}>
          <div>
            <p className={styles.eyebrow}>THE LIBRARY</p>
            <h2 id="library-title">
              {activeSearch ? `Results for "${activeSearch}"` : "Latest videos"}
            </h2>
          </div>
          <div className={styles.pagination}>
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={isLoading || page <= 1}
              aria-label="Previous page"
            >
              ←
            </button>
            <span>
              {page} / {Math.max(totalPages, 1)}
            </span>
            <button
              type="button"
              onClick={() =>
                setPage((current) => Math.min(totalPages, current + 1))
              }
              disabled={isLoading || page >= totalPages}
              aria-label="Next page"
            >
              →
            </button>
          </div>
        </div>

        {listError && (
          <p className={styles.error} role="alert">
            {listError}
          </p>
        )}
        {isLoading && <p className={styles.notice}>Loading videos...</p>}
        {!isLoading && !listError && videos.length === 0 && (
          <p className={styles.empty}>
            {activeSearch
              ? `No videos match "${activeSearch}". Try a different search.`
              : "No videos yet. Once a video has been uploaded and processed, it will appear here."}
          </p>
        )}

        {!isLoading && videos.length > 0 && (
          <div className={styles.grid}>
            {videos.map((video) => {
              const statusStyle =
                video.status === "READY"
                  ? styles.ready
                  : video.status === "FAILED"
                    ? styles.failed
                    : styles.processing;
              return (
                <Link
                  key={video.id}
                  className={styles.card}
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
                    <span className={styles.playIcon}>
                      {video.status === "READY" ? "▶" : "···"}
                    </span>
                    <span className={`${styles.status} ${statusStyle}`}>
                      {video.status}
                    </span>
                  </span>
                  <span className={styles.cardText}>
                    <strong>{video.title}</strong>
                    <span>{formatDate(video.createdAt)}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
