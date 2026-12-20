#!/usr/bin/env bash
# Build the corresponding source from committed software, never from the runtime or home server.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
files=(coltex scripts deploy/cjscope WORKSPACE.md)
git diff --quiet HEAD -- "${files[@]}"
[[ -z $(git ls-files --others --exclude-standard -- "${files[@]}") ]]
dest=coltex/apps/web/public/workspace-source.tar.gz
[[ ! -L $dest && -z $(git ls-files -- "$dest") ]]
tmp=$(mktemp)
trap 'unlink "$tmp"' EXIT
git archive --format=tar --prefix=latex-workspace/ HEAD -- "${files[@]}" | gzip -n > "$tmp"
tar -tzf "$tmp" latex-workspace/coltex/LICENSE latex-workspace/coltex/NOTICE latex-workspace/WORKSPACE.md
install -m 0644 "$tmp" "$dest"
sha256sum "$dest"
