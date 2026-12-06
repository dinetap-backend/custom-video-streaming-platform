# Video upload

`video-upload.tsx` provides a drag-and-drop video upload form with upload
progress. Render it from an authenticated page and pass the current access
token:

```tsx
<VideoUpload accessToken={session.accessToken} />
```

The component requests an upload URL, sends the file directly to object storage,
then asks the API to save the video metadata. The API sets the initial video
status to `PROCESSING`.

After processing finishes, the video's owner can select an automatically
generated frame or upload a custom image from the watch page. The API stores
the selected output object key and serves thumbnails through the CDN or a
short-lived signed URL.
