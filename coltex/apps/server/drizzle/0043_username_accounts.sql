-- Existing credentials, sessions and email logins stay intact.
ALTER TABLE "user" ALTER COLUMN "email" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "username" text;
--> statement-breakpoint
-- Prefer a unique, valid local part. Reserve the numbered fallback namespace
-- during the backfill so even two identical local parts can never collide.
WITH candidates AS (
  SELECT id, lower(split_part(email, '@', 1) COLLATE "C") AS candidate
  FROM "user"
), ranked AS (
  SELECT id, candidate, count(*) OVER (PARTITION BY candidate) AS n,
         row_number() OVER (ORDER BY id) AS ordinal
  FROM candidates
)
UPDATE "user" u
SET username = CASE WHEN r.n = 1 AND r.candidate ~ '^[a-z0-9][a-z0-9._-]{0,31}$'
                          AND r.candidate !~ '^member-[0-9]+$'
                    THEN r.candidate ELSE 'member-' || r.ordinal END
FROM ranked r WHERE r.id = u.id;
--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "username" SET NOT NULL,
  ADD CONSTRAINT "user_username_lowercase" CHECK (username = lower(username COLLATE "C")),
  ADD CONSTRAINT "user_username_unique" UNIQUE (username);
