-- Consent concerns this particular project and owner, never an entire draft family.
CREATE TABLE workspace_writing_permissions (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  owner_id text NOT NULL
);
--> statement-breakpoint
-- A transfer, even one later reversed, requires fresh consent.
CREATE FUNCTION workspace_revoke_writing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM workspace_writing_permissions WHERE project_id = OLD.id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER workspace_writing_owner_change AFTER UPDATE OF owner_id ON projects
  FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id)
  EXECUTE FUNCTION workspace_revoke_writing();
--> statement-breakpoint
-- Each UUID is consumed once, even after the sender or project is deleted.
-- All amounts are millionths of a US dollar. A NULL cost holds the full reservation.
CREATE TABLE workspace_writing_ledger (
  request_id uuid PRIMARY KEY,
  grant_id text NOT NULL,
  user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  project_id text REFERENCES projects(id) ON DELETE SET NULL,
  hold_micros bigint NOT NULL CHECK (hold_micros > 0),
  cost_micros bigint CHECK (cost_micros > 0 AND cost_micros <= hold_micros),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX workspace_writing_user ON workspace_writing_ledger(user_id);
--> statement-breakpoint
CREATE INDEX workspace_writing_grant ON workspace_writing_ledger(grant_id);
