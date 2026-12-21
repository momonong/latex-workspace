-- LaTeX Workspace · 2026-12-21. One project edition per grant. Never persist a bearer value.
CREATE TABLE workspace_guest_links (
  id text PRIMARY KEY,
  edition_id text NOT NULL REFERENCES workspace_editions(id) ON DELETE CASCADE,
  issuer text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  role text NOT NULL CHECK (role IN ('viewer', 'reviewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz,
  window_at timestamptz NOT NULL DEFAULT now(),
  writes integer NOT NULL DEFAULT 0,
  revoked_at timestamptz,
  token_hash text UNIQUE,
  session_hash text UNIQUE,
  CHECK (
    (revoked_at IS NOT NULL AND token_hash IS NULL AND session_hash IS NULL)
    OR (revoked_at IS NULL AND claimed_at IS NULL AND token_hash IS NOT NULL AND session_hash IS NULL)
    OR (revoked_at IS NULL AND claimed_at IS NOT NULL AND token_hash IS NULL AND session_hash IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE INDEX workspace_guest_links_edition ON workspace_guest_links (edition_id, created_at DESC);
