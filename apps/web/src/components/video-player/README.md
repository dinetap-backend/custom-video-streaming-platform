# Video player

`video-player.tsx` provides Video.js controls with HLS.js for adaptive bitrate
playback. It falls back to native HLS for browsers such as Safari. The player
accepts a master playlist URL through its `src` prop; the library page fetches
video details and passes the API-provided playback URL without rewriting it.

For production, configure `CDN_BASE_URL` to the media CDN custom domain. The
API then returns a direct URL to the master playlist in the CDN-backed output
bucket; its relative variant and segment paths resolve against that same
domain. Without a CDN URL, playback falls back to the API proxy.
