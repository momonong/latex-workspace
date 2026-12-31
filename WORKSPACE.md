# LaTeX Workspace

This distribution is a modified version of [ColTex v0.0.6](https://github.com/coltexeditor/coltex/tree/15c85de82da08d469a812383c477a7d08400d23c), modified through 2027-01-01. The application and our changes are offered under the GNU Affero General Public License version 3 only. The original [license](coltex/LICENSE) and [attributions](coltex/NOTICE) are included. Third-party assets retain their respective licenses. LaTeX Workspace is independently maintained.

## What changed

- 2027-01-01 · Migration 0049 adds owner-only dispatch to personally paired computers, a standalone Node connector for Codex and Claude Code, independent private drafts, build status and notifications. A task can disclose one selected TeX file to its designated computer. Only the server can create the result. It rechecks the source, device and authority and rejects unsafe replacements. An operator must verify paid extras are disabled before running the connector. See the [desktop guide](docs/desktop-tasks.md) in the repository.

- 2027-01-01 · Compare two or three working drafts from one project, including paragraphs, compiled PDFs and bibliography checks. Editors need access to each selected draft. Owners can adopt one eligible passage after preview. The server reconstructs the patch, checks the history checkpoint and both live files, and preserves the source. No migration or AI connection is required.

- 2027-01-01 · Migration 0048 adds a separate OAuth-protected MCP endpoint with explicit draft grants, revocation, per-user limits and owner-reviewed suggestions. It reuses the live editor, compilation queue, history and template converter. Personal clients handle their own model subscriptions. The upstream MCP and provider integrations remain disabled. See the [connection guide](docs/agent-connections.md) in the repository.

- 2026-12-31 · Migration 0047 adds per-project owner consent and a durable ledger for optional writing assistance. Only an authorized owner or editor can send an explicitly confirmed prompt and excerpt. A separate restricted OpenAI Responses relay requires a time-limited free-only account check. Without it, requests are denied. The editor never uploads project files automatically. The bilingual, responsive onboarding dialog now supports a larger reading area. See [operator checks](deploy/cjscope/writing/README.md).

- 2026-12-31 · Migration 0046 adds two tables for site-owner allocations on accounts and one-time invitations. Team managers can issue regular-member links within a lifetime limit. They cannot administer accounts. Team members receive no project permissions, AI, or further delegation. Registration opens a replayable bilingual guide. Local prompt preparation works without provider access.

- The 2026-12-23 editable versions migration (0045) groups independently owned draft trees. Each has its own collaboration sessions, builds, membership, history and review editions. New drafts start private. The editor rail and library switch versions without restoring over a live draft.
- New application identity, authentication screens, library, per-user layout and bilingual author and review interfaces.
- A new PostgreSQL migration in `apps/server/drizzle/0042_workspace_proofs.sql`. A separate edition comprises one PDF, source archive, projected passages and private source coordinates. Thread actions have an actor, timestamp and immutable prior events within the record.
- Owner and editor retain live draft access. Registered reviewers and viewers get only the latest edition. The owner creates editions and decides suggested replacements. The authorizing server checks every request, applies uniquely matched prose edits to the current document and preserves ambiguous requests for manual handling. The text projection supports a subset of TeX. Always inspect the compiled PDF before publication.
- The 2026-12-21 account migration (0043) adds case-insensitive usernames and optional email with legacy sign-in compatibility. The guest migration (0044) adds revocable, time-limited, single-browser access to one edition. Guest viewers get its PDF. Guest reviewers can discuss and propose changes. Copy changes prepares text locally. Copy changes never calls an inference service.
- Old change-tracking writes, upstream AI, upstream MCP and remote networking routes have been disabled. The production compiler uses an isolated network namespace and a local UNIX socket for the queue. Docker-based local development uses the existing TCP queue. Use isolated test data. The server supports one running instance.

## Rebuild

Use the supplied `coltex/` tree, including the frozen pnpm lockfile and Dockerfiles. The web build serves the corresponding source at `/workspace-source.tar.gz`. In a checkout run `scripts/source.sh` before building. From this downloaded archive copy the original downloaded gzip file there as `coltex/apps/web/public/workspace-source.tar.gz`. Do not add it to Git.

```sh
cd coltex
docker build -f apps/server/Dockerfile -t workspace-server .
docker build --build-arg EDITION=standard -f services/compiler/Dockerfile -t workspace-compiler .
```

Builds require downloads specified by the upstream Dockerfiles. `coltex/docker-compose.yml` documents the upstream services and volumes. Use only fresh, private storage and unique credentials. Keep the first-run setup on an isolated interface until the administrator exists. For Biber use an empty read-only mount at `/opt/biber-par` so the existing worker creates a private cache for each project. A dedicated deployment example for systemd 259 is included under `deploy/cjscope/`. It needs site-specific paths, domain, identities, credentials, and validation. Do not run a system-wide installer to try the editor. In an existing upstream installation, preserve a restorable backup and reconcile outstanding tracked edits before switching. There is no automatic conversion of pending upstream edits.
