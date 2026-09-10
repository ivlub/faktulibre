#!/usr/bin/env bash
# Run FaktuLibre without Docker. Needs Python 3.11+, Node 20+, and the
# Pango/Cairo system libraries WeasyPrint renders through:
#   Debian/Ubuntu:  sudo apt install libpango-1.0-0 libpangoft2-1.0-0 libcairo2 fonts-lato
#   macOS:          brew install pango cairo gdk-pixbuf libffi
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d .venv ]; then
  echo "→ creating virtualenv"
  python3 -m venv .venv
fi
./.venv/bin/pip install -q --upgrade pip
./.venv/bin/pip install -q -r backend/requirements.txt

echo "→ building the frontend"
(cd frontend && npm install --silent --no-audit --no-fund && npm run build)

echo "→ starting on http://127.0.0.1:8000"
cd backend
exec ../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
