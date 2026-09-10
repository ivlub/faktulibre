from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlmodel import Session, select

from ..config import LOGO_DIR
from ..db import get_session
from ..models import BankAccount, CompanyProfile
from ..schemas import BankAccountIn, ProfileIn
from ..services.i18n import LANGUAGES

router = APIRouter(prefix="/api/settings", tags=["settings"])

ALLOWED_LOGO_TYPES = {".png", ".jpg", ".jpeg", ".svg", ".webp"}


def _profile(session: Session) -> CompanyProfile:
    profile = session.get(CompanyProfile, 1)
    if profile is None:
        profile = CompanyProfile(id=1)
        session.add(profile)
        session.commit()
        session.refresh(profile)
    return profile


@router.get("")
def get_settings(session: Session = Depends(get_session)):
    profile = _profile(session)
    accounts = session.exec(select(BankAccount).order_by(BankAccount.sort_order, BankAccount.id)).all()
    return {"profile": profile, "bank_accounts": accounts, "languages": LANGUAGES}


@router.put("")
def update_settings(payload: ProfileIn, session: Session = Depends(get_session)):
    profile = _profile(session)
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(profile, key, value)
    profile.updated_at = datetime.utcnow()
    session.add(profile)
    session.commit()
    session.refresh(profile)
    return profile


@router.post("/logo")
async def upload_logo(file: UploadFile = File(...), session: Session = Depends(get_session)):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in ALLOWED_LOGO_TYPES:
        raise HTTPException(400, f"Unsupported logo type '{suffix}'. Use PNG, JPG, SVG or WebP.")

    content = await file.read()
    if len(content) > 4 * 1024 * 1024:
        raise HTTPException(400, "Logo must be 4 MB or smaller.")

    filename = f"logo{suffix}"
    (LOGO_DIR / filename).write_bytes(content)

    profile = _profile(session)
    profile.logo_filename = filename
    session.add(profile)
    session.commit()
    return {"logo_filename": filename}


@router.delete("/logo")
def delete_logo(session: Session = Depends(get_session)):
    profile = _profile(session)
    if profile.logo_filename:
        target = LOGO_DIR / profile.logo_filename
        if target.exists():
            target.unlink()
        profile.logo_filename = ""
        session.add(profile)
        session.commit()
    return {"ok": True}


@router.get("/bank-accounts")
def list_accounts(session: Session = Depends(get_session)):
    return session.exec(select(BankAccount).order_by(BankAccount.sort_order, BankAccount.id)).all()


@router.post("/bank-accounts")
def create_account(payload: BankAccountIn, session: Session = Depends(get_session)):
    account = BankAccount(**payload.model_dump())
    if account.is_default:
        _clear_defaults(session)
    session.add(account)
    session.commit()
    session.refresh(account)
    return account


@router.put("/bank-accounts/{account_id}")
def update_account(account_id: int, payload: BankAccountIn, session: Session = Depends(get_session)):
    account = session.get(BankAccount, account_id)
    if account is None:
        raise HTTPException(404, "Bank account not found.")
    data = payload.model_dump(exclude_unset=True)
    if data.get("is_default"):
        _clear_defaults(session)
    for key, value in data.items():
        setattr(account, key, value)
    session.add(account)
    session.commit()
    session.refresh(account)
    return account


@router.delete("/bank-accounts/{account_id}")
def delete_account(account_id: int, session: Session = Depends(get_session)):
    account = session.get(BankAccount, account_id)
    if account is None:
        raise HTTPException(404, "Bank account not found.")
    # Invoices keep a frozen copy of the account, so archiving is safe here.
    session.delete(account)
    session.commit()
    return {"ok": True}


def _clear_defaults(session: Session) -> None:
    for other in session.exec(select(BankAccount).where(BankAccount.is_default == True)).all():  # noqa: E712
        other.is_default = False
        session.add(other)
