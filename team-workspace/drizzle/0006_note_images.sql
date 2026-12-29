CREATE TABLE note_images (
  id TEXT PRIMARY KEY NOT NULL,
  content_type TEXT NOT NULL,
  encoded TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created INTEGER NOT NULL
);
