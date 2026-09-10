"""FaktuLibre — a local-first invoicing app.

Serves the JSON API and, in production, the built React SPA from the same origin
so the whole thing is one process behind one port.
"""
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import DATA_DIR, IMPORT_DIR, STATIC_DIR
from .db import init_db
from .routers import contacts, exports, imports, invoices, settings

logging.basicConfig(level=logging.INFO, format="%(levelname)s  %(message)s")
# WeasyPrint and fontTools log every CSS rule and glyph at INFO; keep them quiet.
for noisy in ("weasyprint", "fontTools", "fontTools.subset", "fontTools.ttLib", "PIL"):
    logging.getLogger(noisy).setLevel(logging.ERROR)
log = logging.getLogger("faktulibre")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    log.info("data directory:   %s", DATA_DIR)
    log.info("import directory: %s", IMPORT_DIR)
    yield


app = FastAPI(
    title="FaktuLibre",
    version="1.0.0",
    description="Local-first invoicing: issue, export and analyse.",
    lifespan=lifespan,
)

# The SPA is same-origin in production; these origins cover `npm run dev`.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

for module in (settings, contacts, invoices, exports, imports):
    app.include_router(module.router)

# reports imports lazily to keep the module list above readable
from .routers import reports  # noqa: E402

app.include_router(reports.router)


@app.get("/api/health")
def health():
    return {"ok": True, "app": "faktulibre", "data_dir": str(DATA_DIR)}


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    log.exception("unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": f"{type(exc).__name__}: {exc}"})


# ---- static SPA (present only after the frontend is built) ----
if STATIC_DIR.exists() and (STATIC_DIR / "index.html").exists():
    assets = STATIC_DIR / "assets"
    if assets.exists():
        app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")

    @app.get("/{full_path:path}")
    def spa(full_path: str):
        """Serve real files where they exist, otherwise hand routing to the SPA."""
        candidate = STATIC_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(STATIC_DIR / "index.html")
else:
    @app.get("/")
    def dev_placeholder():
        return {
            "app": "faktulibre",
            "note": "Frontend not built. Run `npm run dev` in ./frontend, or build the Docker image.",
            "api_docs": "/docs",
        }
