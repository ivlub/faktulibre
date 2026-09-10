from datetime import datetime
from decimal import Decimal
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlmodel import Session, func, or_, select

from ..db import get_session
from ..models import Contact, Invoice
from ..schemas import ContactIn

router = APIRouter(prefix="/api/contacts", tags=["contacts"])


@router.get("")
def list_contacts(
    q: Optional[str] = None,
    archived: bool = False,
    session: Session = Depends(get_session),
):
    statement = select(Contact).where(Contact.archived == archived)
    if q:
        pattern = f"%{q.strip()}%"
        statement = statement.where(
            or_(Contact.name.ilike(pattern), Contact.ico.ilike(pattern),
                Contact.city.ilike(pattern), Contact.email.ilike(pattern))
        )
    contacts = session.exec(statement.order_by(func.lower(Contact.name))).all()

    # Attach lifetime totals so the list can be sorted and scanned meaningfully.
    # Summed in Python: SQL SUM() would return the Money column's raw scaled
    # integer without going through the type decoder.
    totals: dict = {}
    for contact_id, total_czk in session.exec(
        select(Invoice.contact_id, Invoice.total_czk).where(Invoice.status != "cancelled")
    ).all():
        bucket = totals.setdefault(contact_id, {"invoice_count": 0, "revenue_czk": Decimal(0)})
        bucket["invoice_count"] += 1
        bucket["revenue_czk"] += total_czk or Decimal(0)

    return [
        {**contact.model_dump(),
         **totals.get(contact.id, {"invoice_count": 0, "revenue_czk": 0})}
        for contact in contacts
    ]


@router.post("")
def create_contact(payload: ContactIn, session: Session = Depends(get_session)):
    contact = Contact(**payload.model_dump())
    session.add(contact)
    session.commit()
    session.refresh(contact)
    return contact


@router.get("/{contact_id}")
def get_contact(contact_id: int, session: Session = Depends(get_session)):
    contact = session.get(Contact, contact_id)
    if contact is None:
        raise HTTPException(404, "Contact not found.")

    invoices = session.exec(
        select(Invoice).where(Invoice.contact_id == contact_id).order_by(Invoice.issue_date.desc())
    ).all()
    revenue = sum((i.total_czk or Decimal(0)) for i in invoices if i.status != "cancelled")
    return {
        **contact.model_dump(),
        "invoice_count": len(invoices),
        "revenue_czk": revenue,
        "invoices": [
            {"id": i.id, "number": i.number, "issue_date": i.issue_date, "total": i.total,
             "currency": i.currency, "total_czk": i.total_czk, "status": i.status}
            for i in invoices
        ],
    }


@router.put("/{contact_id}")
def update_contact(contact_id: int, payload: ContactIn, session: Session = Depends(get_session)):
    contact = session.get(Contact, contact_id)
    if contact is None:
        raise HTTPException(404, "Contact not found.")
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(contact, key, value)
    contact.updated_at = datetime.utcnow()
    session.add(contact)
    session.commit()
    session.refresh(contact)
    return contact


@router.delete("/{contact_id}")
def delete_contact(contact_id: int, session: Session = Depends(get_session)):
    contact = session.get(Contact, contact_id)
    if contact is None:
        raise HTTPException(404, "Contact not found.")

    in_use = session.exec(
        select(func.count(Invoice.id)).where(Invoice.contact_id == contact_id)
    ).one()
    if in_use:
        # Keep the history intact; archive instead of deleting.
        contact.archived = True
        session.add(contact)
        session.commit()
        return {"ok": True, "archived": True,
                "message": f"Contact has {in_use} invoice(s) and was archived instead of deleted."}

    session.delete(contact)
    session.commit()
    return {"ok": True, "archived": False}


@router.get("/lookup/ares/{ico}")
def lookup_ares(ico: str):
    """Look up a Czech company in the public ARES registry by IČO."""
    ico = "".join(ch for ch in ico if ch.isdigit()).zfill(8)
    url = f"https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/{ico}"
    try:
        response = httpx.get(url, timeout=10.0, headers={"accept": "application/json"})
        if response.status_code == 404:
            raise HTTPException(404, f"IČO {ico} not found in ARES.")
        response.raise_for_status()
        payload = response.json()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, f"ARES is unreachable: {exc}")

    address = payload.get("sidlo") or {}
    street = address.get("nazevUlice") or address.get("nazevCastiObce") or ""
    number = "/".join(
        str(part) for part in (address.get("cisloDomovni"), address.get("cisloOrientacni")) if part
    )
    return {
        "name": payload.get("obchodniJmeno", ""),
        "ico": payload.get("ico", ico),
        "dic": payload.get("dic", "") or "",
        "street": f"{street} {number}".strip(),
        "city": address.get("nazevObce", ""),
        "zip": str(address.get("psc", "") or ""),
        "country_code": "CZ",
    }
