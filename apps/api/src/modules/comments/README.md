# Comments module

- `GET /videos/:videoId/comments` lists up to 100 newest comments.
- `POST /videos/:videoId/comments` creates a comment for the authenticated user.
- `PATCH /videos/:videoId/comments/:commentId` edits the owner's comment.
- `DELETE /videos/:videoId/comments/:commentId` deletes the owner's comment.

Mutations require a bearer access token. Comment text is limited to 2,000
characters, and the API enforces comment ownership.
