"use client";

import { useEffect, useRef, useState } from "react";
import type Hls from "hls.js";
import styles from "./video-player.module.css";

interface VideoPlayerProps {
  src: string;
  title: string;
  poster?: string;
  onWatchTime?: (seconds: number) => void;
}

export default function VideoPlayer({
  src,
  title,
  poster,
  onWatchTime
}: VideoPlayerProps) {
  const playerContainer = useRef<HTMLDivElement>(null);
  const posterRef = useRef(poster);
  const playerRef = useRef<ReturnType<
    typeof import("video.js").default
  > | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    posterRef.current = poster;
    const videoElement = playerContainer.current?.querySelector("video");
    if (videoElement) {
      videoElement.poster = poster ?? "";
    }
    // Video.js draws its own poster and ignores later changes to the element.
    playerRef.current?.poster(poster ?? "");
  }, [poster]);

  useEffect(() => {
    const container = playerContainer.current;
    if (!container) {
      return;
    }

    let disposed = false;
    let player: ReturnType<typeof import("video.js").default> | undefined;
    let hls: Hls | undefined;
    const videoElement = document.createElement("video");
    videoElement.className = "video-js vjs-big-play-centered";
    videoElement.setAttribute("playsinline", "");
    videoElement.setAttribute("aria-label", title);
    let lastPlaybackTime: number | null = null;
    let pendingWatchSeconds = 0;

    function flushWatchTime() {
      const seconds = Math.floor(pendingWatchSeconds);
      if (seconds > 0) {
        pendingWatchSeconds -= seconds;
        onWatchTime?.(seconds);
      }
    }

    const handlePlaying = () => {
      lastPlaybackTime = videoElement.currentTime;
    };
    const handleTimeUpdate = () => {
      const currentTime = videoElement.currentTime;
      if (
        !videoElement.paused &&
        !videoElement.seeking &&
        lastPlaybackTime !== null
      ) {
        const elapsed = currentTime - lastPlaybackTime;
        if (elapsed > 0 && elapsed <= 2) {
          pendingWatchSeconds += elapsed;
          if (pendingWatchSeconds >= 15) {
            flushWatchTime();
          }
        }
      }
      lastPlaybackTime =
        videoElement.paused || videoElement.seeking ? null : currentTime;
    };
    const handlePause = () => {
      lastPlaybackTime = null;
      flushWatchTime();
    };
    const handleSeeking = () => {
      lastPlaybackTime = null;
    };
    const handleSeeked = () => {
      lastPlaybackTime = videoElement.currentTime;
    };
    const handleWaiting = () => {
      lastPlaybackTime = null;
      flushWatchTime();
    };

    videoElement.addEventListener("playing", handlePlaying);
    videoElement.addEventListener("timeupdate", handleTimeUpdate);
    videoElement.addEventListener("pause", handlePause);
    videoElement.addEventListener("seeking", handleSeeking);
    videoElement.addEventListener("seeked", handleSeeked);
    videoElement.addEventListener("waiting", handleWaiting);
    videoElement.addEventListener("ended", handlePause);
    if (posterRef.current) {
      videoElement.poster = posterRef.current;
    }
    container.appendChild(videoElement);
    setError(null);

    async function initializePlayer() {
      const [{ default: videojs }, { default: HlsPlayer }] = await Promise.all([
        import("video.js"),
        import("hls.js")
      ]);
      if (disposed) {
        return;
      }

      player = videojs(videoElement, {
        controls: true,
        fluid: true,
        responsive: true,
        preload: "metadata",
        playbackRates: [0.5, 0.75, 1, 1.25, 1.5, 2]
      });
      playerRef.current = player;
      player.on("error", () => {
        const playerError = player?.error();
        if (playerError) {
          setError(playerError.message || "The video could not be played.");
        }
      });

      if (HlsPlayer.isSupported()) {
        hls = new HlsPlayer({
          enableWorker: true,
          capLevelToPlayerSize: true
        });
        hls.on(HlsPlayer.Events.ERROR, (_event, data) => {
          if (!disposed && data.fatal) {
            setError("The stream could not be loaded. Please try again later.");
          }
        });
        hls.loadSource(src);
        hls.attachMedia(videoElement);
      } else if (videoElement.canPlayType("application/vnd.apple.mpegurl")) {
        player.src({ src, type: "application/vnd.apple.mpegurl" });
      } else {
        setError("This browser does not support HLS video playback.");
      }
    }

    void initializePlayer().catch(() => {
      if (!disposed) {
        setError("The video player could not be initialized.");
      }
    });

    return () => {
      disposed = true;
      flushWatchTime();
      videoElement.removeEventListener("playing", handlePlaying);
      videoElement.removeEventListener("timeupdate", handleTimeUpdate);
      videoElement.removeEventListener("pause", handlePause);
      videoElement.removeEventListener("seeking", handleSeeking);
      videoElement.removeEventListener("seeked", handleSeeked);
      videoElement.removeEventListener("waiting", handleWaiting);
      videoElement.removeEventListener("ended", handlePause);
      hls?.destroy();
      playerRef.current = null;
      player?.dispose();
      videoElement.remove();
    };
  }, [onWatchTime, src, title]);

  return (
    <div className={styles.playerShell}>
      <div ref={playerContainer} className={styles.player} />
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
