# Video analytics

- `GET /analytics/videos/:videoId` returns a video's view count and total
  playback watch time to its owner. The route requires a bearer access token.
- `POST /videos/:id/view` increments the public view count.
- `POST /videos/:id/watch-time` adds 1–30 seconds of active playback time.

The player reports elapsed media time in bounded batches, excluding pauses and
seeks. Watch-time totals are approximate and can be affected by playback speed
and browser event timing.
