-- Personal desktop workers use their own credentials. No session cookies, bearer
-- tokens, leases, file contents or proposed patches are persisted here.
CREATE TABLE desktop_pairs (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  code_digest text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes'
);
--> statement-breakpoint
CREATE TABLE desktop_devices (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name text NOT NULL,
  tools text[] NOT NULL CHECK (cardinality(tools) BETWEEN 1 AND 2 AND tools <@ ARRAY['codex','claude']),
  token_digest text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days',
  last_seen timestamptz
);
--> statement-breakpoint
CREATE INDEX desktop_devices_user ON desktop_devices(user_id);
--> statement-breakpoint
-- Keep a minimal deduplication receipt even after a project or the visible history
-- is deleted. It also counts both tools against the same daily allowance.
CREATE TABLE desktop_requests (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  quantity smallint NOT NULL CHECK (quantity BETWEEN 1 AND 2),
  PRIMARY KEY (user_id,request_id)
);
--> statement-breakpoint
CREATE INDEX desktop_requests_day ON desktop_requests(user_id,created_at);
--> statement-breakpoint
CREATE TABLE desktop_tasks (
  id uuid PRIMARY KEY,
  user_id text NOT NULL,
  request_id uuid NOT NULL,
  project_id text NOT NULL,
  device_id uuid NOT NULL,
  tool text NOT NULL CHECK (tool IN ('codex','claude')),
  path text NOT NULL,
  instruction text NOT NULL,
  source_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','finishing','completed','failed','cancelled','expired','unknown')),
  lease_digest text,
  lease_expires_at timestamptz,
  draft_id text REFERENCES projects(id) ON DELETE SET NULL,
  summary text,
  build text CHECK (build IN ('success','failed')),
  error text CHECK (error IN ('invalid','stale','denied','failed','blocked','unknown')),
  UNIQUE(user_id,request_id,tool),
  FOREIGN KEY(user_id,request_id) REFERENCES desktop_requests(user_id,request_id) ON DELETE CASCADE,
  FOREIGN KEY(project_id,user_id) REFERENCES project_members(project_id,user_id) ON DELETE CASCADE,
  CHECK ((status IN ('running','finishing')) = (lease_digest IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK (draft_id IS NULL OR draft_id <> project_id)
);
--> statement-breakpoint
CREATE INDEX desktop_tasks_project ON desktop_tasks(user_id,project_id,created_at);
--> statement-breakpoint
CREATE INDEX desktop_queue ON desktop_tasks(device_id,created_at) WHERE status='queued';
--> statement-breakpoint
CREATE UNIQUE INDEX desktop_busy ON desktop_tasks(device_id,tool) WHERE status IN ('running','finishing');
--> statement-breakpoint
-- Re-enabling access, unarchiving or transferring a draft back never restores work.
CREATE FUNCTION desktop_invalidate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pid text; uid text; did uuid;
BEGIN
  IF TG_TABLE_NAME='projects' THEN pid := OLD.id;
  ELSIF TG_TABLE_NAME='project_members' THEN pid := OLD.project_id; uid := OLD.user_id;
  ELSE did := OLD.id;
  END IF;
  UPDATE desktop_tasks SET status=CASE WHEN status='finishing' THEN 'unknown' ELSE 'cancelled' END,
    error=CASE WHEN status='finishing' THEN 'unknown' ELSE 'denied' END,
    lease_digest=NULL, lease_expires_at=NULL
    WHERE status IN ('queued','running','finishing') AND
    (device_id=did OR (project_id=pid AND (uid IS NULL OR user_id=uid)));
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER desktop_owner_change AFTER UPDATE OF owner_id, template_only ON projects
  FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id OR NEW.template_only)
  EXECUTE FUNCTION desktop_invalidate();
--> statement-breakpoint
CREATE TRIGGER desktop_member_change AFTER UPDATE OF role, trashed_at, archived_at ON project_members
  FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role OR NEW.trashed_at IS NOT NULL OR NEW.archived_at IS NOT NULL)
  EXECUTE FUNCTION desktop_invalidate();
--> statement-breakpoint
CREATE TRIGGER desktop_device_removed AFTER DELETE ON desktop_devices
  FOR EACH ROW EXECUTE FUNCTION desktop_invalidate();
--> statement-breakpoint
CREATE FUNCTION desktop_forget_devices() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE uid text;
BEGIN
  IF TG_TABLE_NAME='user' THEN uid := OLD.id;
  ELSE uid := OLD.user_id;
  END IF;
  DELETE FROM desktop_pairs WHERE user_id=uid;
  DELETE FROM desktop_devices WHERE user_id=uid;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER desktop_user_change AFTER UPDATE OF banned, username, email, role, two_factor_enabled ON "user"
  FOR EACH ROW WHEN (NEW.banned IS TRUE OR OLD.username IS DISTINCT FROM NEW.username OR
    OLD.email IS DISTINCT FROM NEW.email OR OLD.role IS DISTINCT FROM NEW.role OR
    OLD.two_factor_enabled IS DISTINCT FROM NEW.two_factor_enabled)
  EXECUTE FUNCTION desktop_forget_devices();
--> statement-breakpoint
CREATE TRIGGER desktop_credentials_change AFTER UPDATE OF password, user_id, provider_id, account_id ON account
  FOR EACH ROW WHEN (OLD.password IS DISTINCT FROM NEW.password OR OLD.user_id IS DISTINCT FROM NEW.user_id OR
    OLD.provider_id IS DISTINCT FROM NEW.provider_id OR OLD.account_id IS DISTINCT FROM NEW.account_id)
  EXECUTE FUNCTION desktop_forget_devices();
--> statement-breakpoint
CREATE TRIGGER desktop_credentials_removed AFTER DELETE ON account
  FOR EACH ROW EXECUTE FUNCTION desktop_forget_devices();
