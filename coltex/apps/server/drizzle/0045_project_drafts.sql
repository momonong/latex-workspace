-- An editable version is a regular project with its own storage and membership.
-- An opaque family key avoids coupling the lifetime of any two versions.
ALTER TABLE projects
  ADD COLUMN draft_group text,
  ADD COLUMN draft_label text,
  ADD CONSTRAINT projects_draft_pair CHECK (
    (draft_group IS NULL AND draft_label IS NULL) OR
    (draft_group IS NOT NULL AND draft_label IS NOT NULL AND length(draft_label) BETWEEN 1 AND 60)
  );
--> statement-breakpoint
CREATE UNIQUE INDEX projects_draft_name ON projects (draft_group, lower(draft_label COLLATE "C"))
  WHERE draft_group IS NOT NULL;
