#!/usr/bin/env bash
# Write a fresh JSON snapshot into data/backups/ and (optionally) commit it.
#
#   ./backup.sh            snapshot only
#   ./backup.sh --commit   snapshot, then git add + commit
#   ./backup.sh --push     snapshot, commit, then git push
set -euo pipefail

cd "$(dirname "$0")"

PORT="${FAKTULIBRE_PORT:-8080}"
STAMP="$(date +%Y-%m-%d)"
OUT="data/backups/faktulibre-${STAMP}.json"
mkdir -p data/backups

echo "→ exporting from http://127.0.0.1:${PORT}"
if ! curl -fsS "http://127.0.0.1:${PORT}/api/exports/backup.json" -o "${OUT}"; then
  echo "✗ FaktuLibre isn't answering on port ${PORT}."
  echo "  Start it first:  docker compose up -d"
  exit 1
fi

# Keep a stable filename too, so git diffs stay readable across days.
cp "${OUT}" data/backups/latest.json

SIZE=$(wc -c < "${OUT}")
COUNT=$(python3 -c "import json,sys; print(len(json.load(open('${OUT}'))['invoices']))" 2>/dev/null || echo "?")
echo "✓ ${OUT} — ${COUNT} invoices, ${SIZE} bytes"

case "${1:-}" in
  --commit|--push)
    if git remote -v 2>/dev/null | grep -qiE 'github\.com[:/](.+)/(faktulibre)(\.git)?$'; then
      echo "✗ Refusing to commit data into what looks like the public FaktuLibre repo."
      echo "  Push backups to a separate PRIVATE repository instead."
      exit 1
    fi
    if [ ! -d .git ]; then
      echo "✗ Not a git repository yet. Run:  git init && git remote add origin <your-repo>"
      exit 1
    fi
    # data/ is git-ignored in this repository on purpose. Force-adding the
    # snapshot only makes sense in a SEPARATE PRIVATE backup repo.
    git add -f data/backups/latest.json 2>/dev/null || true
    if git diff --cached --quiet; then
      echo "· nothing changed since the last backup"
    else
      git commit -q -m "Backup ${STAMP} (${COUNT} invoices)"
      echo "✓ committed"
    fi
    if [ "${1}" = "--push" ]; then
      git push -q && echo "✓ pushed"
    fi
    ;;
esac
