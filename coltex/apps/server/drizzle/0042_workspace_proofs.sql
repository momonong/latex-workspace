-- LaTeX Workspace · 2026-12-20. One immutable artifact set per submitted edition.
CREATE TABLE workspace_editions (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number integer NOT NULL,
  info jsonb NOT NULL,
  blocks jsonb NOT NULL,
  segments jsonb NOT NULL,
  pdf bytea NOT NULL,
  archive bytea NOT NULL,
  UNIQUE (project_id, number)
);
--> statement-breakpoint
CREATE TABLE workspace_notes (
  id text PRIMARY KEY,
  edition_id text NOT NULL REFERENCES workspace_editions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX workspace_notes_order ON workspace_notes (edition_id, created_at);
