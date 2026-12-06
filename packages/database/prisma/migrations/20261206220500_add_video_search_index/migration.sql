CREATE INDEX "Video_search_text_idx"
ON "Video"
USING GIN (
    to_tsvector(
        'english',
        coalesce("title", '') || ' ' || coalesce("description", '')
    )
);
