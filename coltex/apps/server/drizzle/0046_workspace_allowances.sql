-- LaTeX Workspace · Only existing team commitments are carried forward. Deny by default.
CREATE TABLE workspace_allowances (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  invite_limit integer NOT NULL DEFAULT 0 CHECK (invite_limit BETWEEN 0 AND 1000),
  ai_enabled boolean NOT NULL DEFAULT false,
  budget_cents integer NOT NULL DEFAULT 0 CHECK (budget_cents BETWEEN 0 AND 1000000)
);
--> statement-breakpoint
CREATE TABLE workspace_invite_allowances (
  invite_id text PRIMARY KEY REFERENCES invites(id) ON DELETE CASCADE,
  invite_limit integer NOT NULL CHECK (invite_limit BETWEEN 0 AND 1000),
  ai_enabled boolean NOT NULL,
  budget_cents integer NOT NULL CHECK (budget_cents BETWEEN 0 AND 1000000)
);
--> statement-breakpoint
-- Preserve pre-upgrade team links without allocating extra seats.
INSERT INTO workspace_allowances(user_id, invite_limit)
  SELECT u.id, count(*)::int FROM "user" u JOIN invites i ON i.created_by=u.id
  WHERE u.role='manager' AND (i.used_at IS NOT NULL OR i.expires_at > now())
  GROUP BY u.id;
