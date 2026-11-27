#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-check}"
case "$MODE" in check|sync|accept) ;; *) echo 'Usage: architecture.sh check|sync|accept' >&2; exit 64;; esac
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
URL=https://github.com/ungveloper/development-architecture.git
FILES=(MY_DEVELOPMENT_ARCHITECTURE.md AI_DEVELOPMENT_INSTRUCTIONS.md)
git clone --quiet --depth 1 --branch main --single-branch "$URL" "$TMP/repo"
COMMIT="$(git -C "$TMP/repo" rev-parse HEAD)"
for f in "${FILES[@]}"; do
  test -s "$TMP/repo/$f"
  printf '%s %s\n' "$(git -C "$TMP/repo" rev-parse "HEAD:$f")" "$f" >> "$TMP/current.sha"
done
LOCK="$ROOT/docs/architecture/approved.sha"
DEST="$ROOT/docs/architecture/current"
test -f "$LOCK"
if [[ "$MODE" != check ]]; then
  mkdir -p "$DEST"
  for f in "${FILES[@]}"; do cp "$TMP/repo/$f" "$DEST/$f"; done
  cp "$TMP/current.sha" "$DEST/current.sha"
  printf '%s\n' "$COMMIT" > "$DEST/commit.txt"
  echo "Latest source files: $DEST (commit $COMMIT)"
fi
if cmp -s "$LOCK" "$TMP/current.sha"; then
  echo "Architecture document hashes unchanged ($COMMIT). Read both source files before coding."
  exit 0
fi
echo "Architecture document changes detected ($COMMIT). Review both source files and affected code." >&2
diff -u "$LOCK" "$TMP/current.sha" || true
if [[ "$MODE" == accept ]]; then
  echo 'Approve only after reviewing the sources and reconciling the affected code.'
  read -r -p 'Enter reviewed upstream commit SHA: ' reviewed
  [[ "$reviewed" == "$COMMIT" ]] || { echo 'Approval cancelled.' >&2; exit 2; }
  cp "$TMP/current.sha" "$LOCK"
  echo 'Approved baseline updated. Review git diff and commit manually.'
else
  exit 2
fi
