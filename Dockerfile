# ---------- stage 1: build the React SPA ----------
FROM node:22-alpine AS frontend

WORKDIR /app/frontend
# Vite writes the bundle to ../backend/app/static, so that path must exist.
RUN mkdir -p /app/backend/app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./
RUN npm run build


# ---------- stage 2: runtime ----------
FROM python:3.12-slim

# WeasyPrint renders through Pango/Cairo, and needs real fonts for Czech
# diacritics. Installing them here is what keeps the host setup-free.
RUN apt-get update && apt-get install -y --no-install-recommends \
        libpango-1.0-0 \
        libpangoft2-1.0-0 \
        libharfbuzz0b \
        libharfbuzz-subset0 \
        libcairo2 \
        libgdk-pixbuf-2.0-0 \
        libffi8 \
        libjpeg62-turbo \
        fonts-lato \
        fonts-dejavu-core \
        curl \
    && rm -rf /var/lib/apt/lists/* \
    && fc-cache -f

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    FAKTULIBRE_DATA=/app/data \
    FAKTULIBRE_IMPORT=/app/import-samples

WORKDIR /app

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/ ./backend/
COPY --from=frontend /app/backend/app/static ./backend/app/static

RUN mkdir -p /app/data /app/import-samples

WORKDIR /app/backend
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/api/health || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
