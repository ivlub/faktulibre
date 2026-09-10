"""Batch import orchestration: scan a folder, resolve duplicates, then commit.

Scanning never writes. The UI reviews the proposal and posts back the subset to
keep, so a bad parse can never silently land in the books.
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Dict, List, Optional

from sqlmodel import Session, select

from ..config import EU_COUNTRIES, IMPORT_DIR
from ..models import Contact, Invoice, InvoiceItem
from .pdf_import import parse_pdf
from .qr import czech_iban
from .totals import q


def _serialise(value):
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: _serialise(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_serialise(v) for v in value]
    return value


def scan_folder(folder: Optional[Path] = None) -> dict:
    """Parse every PDF under `folder` and group the results by invoice number."""
    folder = Path(folder or IMPORT_DIR)
    files = sorted(p for p in folder.rglob("*.pdf") if p.is_file())

    parsed: List[dict] = []
    for path in files:
        try:
            result = parse_pdf(path)
        except Exception as exc:  # a corrupt file must not abort the whole scan
            parsed.append({
                "file": str(path.relative_to(folder)),
                "error": f"{type(exc).__name__}: {exc}",
                "confidence": 0.0,
                "warnings": ["Could not be read."],
                "notes": [],
                "data": {},
            })
            continue
        parsed.append({
            "file": str(path.relative_to(folder)),
            "abs_path": str(path),
            "confidence": result.confidence,
            "warnings": result.warnings,
            "notes": result.notes,
            "text_hash": result.text_hash,
            "data": _serialise(result.data),
        })

    groups: Dict[str, List[dict]] = {}
    for entry in parsed:
        number = (entry.get("data") or {}).get("number") or f"?{entry['file']}"
        groups.setdefault(number, []).append(entry)

    candidates: List[dict] = []
    for number, entries in groups.items():
        entries.sort(key=lambda e: (-e["confidence"], e["file"]))
        chosen = entries[0]
        others = entries[1:]
        identical = all(o.get("text_hash") == chosen.get("text_hash") for o in others) if others else True
        candidates.append({
            **chosen,
            "number": number,
            "duplicates": [o["file"] for o in others],
            "duplicates_identical": identical,
            # bool() matters: an empty list would serialise as [], which is
            # falsy in Python but truthy in JavaScript.
            "needs_review": bool(
                chosen["confidence"] < 0.85
                or chosen["warnings"]
                or (others and not identical)
            ),
        })

    candidates.sort(key=lambda c: ((c.get("data") or {}).get("issue_date") or "", c["number"]))
    return {
        "folder": str(folder),
        "files_scanned": len(files),
        "invoices_found": len(candidates),
        "duplicate_files": sum(len(c["duplicates"]) for c in candidates),
        "candidates": candidates,
        "gaps": _find_gaps(candidates),
    }


def _find_gaps(candidates: List[dict]) -> List[str]:
    """Report missing sequence numbers per year, e.g. a 2025-08 that never arrived."""
    by_year: Dict[str, List[int]] = {}
    for candidate in candidates:
        number = candidate["number"]
        parts = number.split("-")
        if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
            by_year.setdefault(parts[0], []).append(int(parts[1]))

    gaps: List[str] = []
    for year, sequences in by_year.items():
        present = set(sequences)
        for n in range(1, max(present) + 1):
            if n not in present:
                gaps.append(f"{year}-{n:02d}")
    return sorted(gaps)


def _find_or_create_contact(session: Session, client: dict) -> Optional[Contact]:
    name = (client.get("name") or "").strip()
    if not name:
        return None

    ico = (client.get("ico") or "").strip()
    contact = None
    if ico:
        contact = session.exec(select(Contact).where(Contact.ico == ico)).first()
    if contact is None:
        contact = session.exec(select(Contact).where(Contact.name == name)).first()

    if contact is None:
        contact = Contact(
            name=name,
            street=client.get("street", ""),
            street2=client.get("street2", ""),
            city=client.get("city", ""),
            zip=client.get("zip", ""),
            country_code=client.get("country_code", "") or "CZ",
            ico=ico,
            dic=client.get("dic", ""),
            vat_id=client.get("vat_id", ""),
        )
        session.add(contact)
        session.flush()
    else:
        # Backfill anything the existing record is missing, never overwrite.
        for field_name, key in (
            ("street", "street"), ("city", "city"), ("zip", "zip"),
            ("ico", "ico"), ("dic", "dic"), ("vat_id", "vat_id"),
        ):
            if not getattr(contact, field_name) and client.get(key):
                setattr(contact, field_name, client[key])
    return contact


def commit_candidates(session: Session, candidates: List[dict], overwrite: bool = False) -> dict:
    created, skipped, errors = [], [], []

    for candidate in candidates:
        data = candidate.get("data") or {}
        number = data.get("number")
        if not number:
            errors.append({"file": candidate.get("file"), "error": "Missing invoice number."})
            continue

        existing = session.exec(select(Invoice).where(Invoice.number == number)).first()
        if existing and not overwrite:
            skipped.append({"number": number, "reason": "Already in the database."})
            continue
        if existing and overwrite:
            session.delete(existing)
            session.flush()

        client = data.get("client") or {}
        contact = _find_or_create_contact(session, client)
        currency = (data.get("currency") or "CZK").upper()
        country = (client.get("country_code") or "").upper()

        issue_date = _as_date(data.get("issue_date"))
        due_date = _as_date(data.get("due_date")) or issue_date
        if not issue_date:
            errors.append({"file": candidate.get("file"), "error": "Missing issue date."})
            continue

        items_data = data.get("items") or []
        subtotal = sum((Decimal(str(i.get("total") or 0)) for i in items_data), Decimal(0))
        total = Decimal(str(data["total"])) if data.get("total") is not None else subtotal
        rate = Decimal(str(data.get("exchange_rate") or 1))
        total_czk = (
            Decimal(str(data["total_czk"])) if data.get("total_czk") is not None
            else (total if currency == "CZK" else q(total * rate))
        )

        # Czech invoices print only the domestic account number; the QR payment
        # standards need an IBAN, so derive it rather than losing the QR code.
        account_number = data.get("bank_account_number", "")
        iban = data.get("bank_iban", "") or czech_iban(account_number)

        invoice = Invoice(
            number=number,
            variable_symbol=data.get("variable_symbol", ""),
            order_number=data.get("order_number", ""),
            contact_id=contact.id if contact else None,
            client_name=client.get("name", ""),
            client_street=client.get("street", ""),
            client_street2=client.get("street2", ""),
            client_city=client.get("city", ""),
            client_zip=client.get("zip", ""),
            client_country_code=country,
            client_ico=client.get("ico", ""),
            client_dic=client.get("dic", ""),
            client_vat_id=client.get("vat_id", ""),
            issue_date=issue_date,
            due_date=due_date,
            taxable_date=_as_date(data.get("taxable_date")),
            currency=currency,
            exchange_rate=rate,
            language=data.get("language", "cs"),
            bank_account_number=account_number,
            bank_iban=iban,
            bank_bic=data.get("bank_bic", ""),
            payment_method=data.get("payment_method", "bank"),
            reverse_charge=bool(data.get("reverse_charge")) or (
                country in EU_COUNTRIES and country != "CZ" and bool(client.get("vat_id"))
            ),
            vat_mode="none",
            subtotal=q(subtotal, currency),
            vat_total=Decimal(0),
            total=q(total, currency),
            total_czk=q(total_czk, "CZK"),
            status="paid",
            note=data.get("note", ""),
            source="imported",
            import_filename=candidate.get("file", ""),
            import_confidence=candidate.get("confidence"),
            import_warnings="\n".join(candidate.get("warnings") or []),
        )
        session.add(invoice)
        session.flush()

        for position, item in enumerate(items_data):
            session.add(InvoiceItem(
                invoice_id=invoice.id,
                position=position,
                name=item.get("name", ""),
                quantity=Decimal(str(item.get("quantity") or 1)),
                unit=item.get("unit", ""),
                unit_price=Decimal(str(item.get("unit_price") or 0)),
                vat_rate=Decimal(0),
                total=Decimal(str(item.get("total") or 0)),
            ))
        created.append({"number": number, "total": str(invoice.total), "currency": currency})

    session.commit()
    return {"created": created, "skipped": skipped, "errors": errors,
            "created_count": len(created), "skipped_count": len(skipped)}


def _as_date(value) -> Optional[date]:
    if value is None or value == "":
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        return None
