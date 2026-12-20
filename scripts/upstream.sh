#!/usr/bin/env bash
# Compare against a pinned SHA-1 checkout without changing either repo.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
src=${1:?provide a ColTex Git checkout}
next=${2:?provide its full commit SHA-1}
old=$(cat scripts/coltex-base)
[[ $next =~ ^[a-f0-9]{40}$ && $old =~ ^[a-f0-9]{40}$ ]]
[[ $(git -C "$src" remote get-url origin) == https://github.com/coltexeditor/coltex.git ]]
[[ $(git -C "$src" rev-parse --show-object-format) == sha1 ]]
git -C "$src" merge-base --is-ancestor "$old" "$next"
if [[ $next == "$old" ]]; then
  git -C "$src" ls-tree -rz "$old" | python3 -c '
import hashlib,sys,pathlib,stat
count=0
for row in sys.stdin.buffer.read().split(b"\0"):
    if not row:continue
    meta,file=row.split(b"\t",1)
    mode,kind,oid=meta.split()
    assert kind==b"blob"
    p=pathlib.Path("coltex")/file.decode()
    data=p.read_bytes()
    if hashlib.sha1(b"blob %d\0"%len(data)+data).hexdigest().encode()!=oid or bool(p.stat().st_mode & 0o111)!=(mode==b"100755"):
        print("modified",p,file=sys.stderr)
    count+=1
print(count,"upstream files compared",file=sys.stderr)'
  exit
fi
patch=$(mktemp)
trap 'unlink "$patch"' EXIT
git -C "$src" diff --no-ext-diff --no-textconv --no-renames --binary --full-index "$old" "$next" -- > "$patch"
git apply --stat --directory=coltex "$patch" >&2
git apply --check --directory=coltex "$patch"
cat "$patch"
