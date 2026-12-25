-- "The edit": a funny video cut from a night's photos and videos. The shot list
-- is stored here; the finished video is a normal night_uploads row (is_edit = 1),
-- so the album, keep/toss and the drop treat it like any other file.
CREATE TABLE night_edits (
  night_id    TEXT NOT NULL REFERENCES nights (id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  plan        TEXT NOT NULL,                       -- JSON EditPlan (src/lib/edit-plan.ts)
  created_at  TEXT NOT NULL,
  PRIMARY KEY (night_id, version)
);
ALTER TABLE nights ADD COLUMN edit_generations INTEGER NOT NULL DEFAULT 0;
ALTER TABLE nights ADD COLUMN edit_since TEXT;     -- lock while a shot list is being written
ALTER TABLE night_uploads ADD COLUMN is_edit INTEGER NOT NULL DEFAULT 0;
