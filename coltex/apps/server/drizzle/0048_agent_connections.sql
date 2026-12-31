-- Only grants approved in the web app persist. OAuth credentials are stored as digests.
CREATE TABLE agent_clients (
  id text PRIMARY KEY,
  name text NOT NULL,
  redirects text[] NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE agent_connections (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES agent_clients(id),
  resource text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('read','suggest','fork','edit')),
  templates boolean NOT NULL DEFAULT false CHECK (NOT templates OR mode IN ('fork','edit')),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  code_digest text UNIQUE,
  code_expires_at timestamptz NOT NULL DEFAULT now() + interval '90 seconds',
  challenge text NOT NULL,
  redirect_uri text NOT NULL,
  access_digest text UNIQUE,
  access_expires_at timestamptz,
  refresh_digest text UNIQUE,
  UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX agent_by_user ON agent_connections(user_id);
--> statement-breakpoint
-- Reuse of an already rotated refresh token invalidates its whole connection.
CREATE TABLE agent_rotations (
  digest text PRIMARY KEY,
  connection_id uuid NOT NULL REFERENCES agent_connections(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE agent_editor_consent (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE agent_scopes (
  connection_id uuid NOT NULL,
  user_id text NOT NULL,
  project_id text NOT NULL,
  editable boolean NOT NULL,
  PRIMARY KEY (connection_id, project_id),
  FOREIGN KEY (connection_id, user_id) REFERENCES agent_connections(id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, user_id) REFERENCES project_members(project_id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX agent_by_project ON agent_scopes(project_id, user_id);
--> statement-breakpoint
-- Across connections and server restarts, keep only the current UTC day per user.
CREATE TABLE agent_limits (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  day date NOT NULL,
  creations integer NOT NULL,
  written_bytes bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE agent_suggestions (
  id uuid PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  path text NOT NULL,
  digest text NOT NULL,
  original text NOT NULL,
  replacement text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','applying','accepted','dismissed','check'))
);
--> statement-breakpoint
CREATE INDEX agent_suggestions_by_project ON agent_suggestions(project_id,state);
--> statement-breakpoint
-- Permissions must not spring back on a later transfer, unban, re-invite or re-enable.
CREATE FUNCTION agent_project_reset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM agent_scopes WHERE project_id = OLD.id;
  DELETE FROM agent_editor_consent WHERE project_id = OLD.id;
  UPDATE agent_suggestions SET state='check' WHERE project_id=OLD.id AND state='pending';
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER agent_project_reset AFTER UPDATE OF owner_id, template_only ON projects
  FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id OR NEW.template_only)
  EXECUTE FUNCTION agent_project_reset();
--> statement-breakpoint
CREATE FUNCTION agent_member_reset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM agent_scopes WHERE project_id=OLD.project_id AND user_id=OLD.user_id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER agent_member_reset AFTER UPDATE OF role, trashed_at, archived_at ON project_members
  FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role OR NEW.trashed_at IS NOT NULL OR NEW.archived_at IS NOT NULL)
  EXECUTE FUNCTION agent_member_reset();
--> statement-breakpoint
CREATE FUNCTION agent_user_reset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM agent_connections WHERE user_id=OLD.id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER agent_user_reset AFTER UPDATE OF banned ON "user"
  FOR EACH ROW WHEN (NEW.banned IS TRUE) EXECUTE FUNCTION agent_user_reset();
