# Video upload

`creator-upload-panel.tsx` renders the creator upload form on the `/upload`
page. Users can sign in or create an account there; once authenticated, the
panel shows the drag-and-drop upload form with upload progress.

The reusable `video-upload.tsx` component takes the current session and a
callback so it can keep refreshed tokens synchronized:

```tsx
<VideoUpload session={session} onSessionChange={setSession} />
```

The component requests an upload URL, sends the file directly to object storage,
then asks the API to save the video metadata. The API sets the initial video
status to `PROCESSING`.

After processing finishes, the video's owner can select an automatically
generated frame or upload a custom image from the watch page. The API stores
the selected output object key and serves thumbnails through the CDN or a
short-lived signed URL.
