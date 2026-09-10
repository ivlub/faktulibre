"""Importing historical invoice PDFs."""
import shutil
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlmodel import Session

from ..config import IMPORT_DIR, UPLOAD_DIR
from ..db import get_session
from ..schemas import ImportCommitIn
from ..services.importer import commit_candidates, scan_folder

router = APIRouter(prefix="/api/import", tags=["import"])


@router.get("/scan")
def scan(folder: Optional[str] = None):
    """Parse every PDF in the import folder without writing anything."""
    target = Path(folder) if folder else IMPORT_DIR
    if not target.exists():
        raise HTTPException(404, f"Folder not found: {target}")
    return scan_folder(target)


@router.post("/upload")
async def upload(files: List[UploadFile] = File(...)):
    """Drop PDFs into the import folder from the browser, then rescan."""
    saved = []
    for upload_file in files:
        name = Path(upload_file.filename or "invoice.pdf").name
        if not name.lower().endswith(".pdf"):
            continue
        destination = UPLOAD_DIR / name
        with destination.open("wb") as handle:
            shutil.copyfileobj(upload_file.file, handle)
        saved.append(name)

    if not saved:
        raise HTTPException(400, "No PDF files were uploaded.")
    return {"saved": saved, "folder": str(UPLOAD_DIR), **scan_folder(UPLOAD_DIR)}


@router.post("/commit")
def commit(payload: ImportCommitIn, session: Session = Depends(get_session)):
    if not payload.candidates:
        raise HTTPException(400, "Nothing selected to import.")
    return commit_candidates(session, payload.candidates, overwrite=payload.overwrite)
