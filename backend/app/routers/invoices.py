from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import HTMLResponse
from sqlmodel import Session, select

from ..config import EU_COUNTRIES
from ..db import get_session
from ..models import BankAccount, CompanyProfile, Contact, Invoice, InvoiceItem
from ..schemas import InvoiceIn, StatusIn
from ..services import fx, pdf as pdf_service
from ..services.invoice_query import InvoiceFilters, find_invoices, ordered
from ..services.numbering import next_invoice_number
from ..services.qr import czech_iban
from ..services.totals import compute_totals, line_total, q

router = APIRouter(prefix="/api/invoices", tags=["invoices"])

VALID_STATUSES = {"draft", "issued", "paid", "cancelled"}


def _profile(session: Session) -> CompanyProfile:
    profile = session.get(CompanyProfile, 1)
    if profile is None:
        raise HTTPException(500, "Company profile is missing.")
    return profile


def _serialise(invoice: Invoice, items) -> dict:
    data = invoice.model_dump()
    data["items"] = [item.model_dump() for item in items]
    data["is_overdue"] = (
        invoice.status == "issued" and invoice.due_date is not None and invoice.due_date < date.today()
    )
    return data


@router.get("/next-number")
def get_next_number(issue_date: Optional[date] = None, session: Session = Depends(get_session)):
    return next_invoice_number(session, issue_date or date.today())


def _row(i: Invoice, today: date) -> dict:
    overdue = i.status == "issued" and i.due_date is not None and i.due_date < today
    return {
        "id": i.id, "number": i.number, "client_name": i.client_name,
        "contact_id": i.contact_id, "issue_date": i.issue_date, "due_date": i.due_date,
        "currency": i.currency, "total": i.total, "total_czk": i.total_czk,
        "status": i.status, "paid_on": i.paid_on, "source": i.source,
        "reverse_charge": i.reverse_charge,
        "client_country_code": i.client_country_code,
        "variable_symbol": i.variable_symbol,
        "is_overdue": overdue,
        # positive = days past due; negative = days left until due
        "days_overdue": (today - i.due_date).days if i.status == "issued" and i.due_date else None,
        "days_to_payment": (i.paid_on - i.issue_date).days if i.status == "paid" and i.paid_on else None,
    }


@router.get("")
def list_invoices(
    filters: InvoiceFilters = Depends(),
    sort: Optional[str] = None,
    direction: Optional[str] = Query(None, alias="dir"),
    limit: int = Query(500, le=5000),
    offset: int = 0,
    session: Session = Depends(get_session),
):
    statement = ordered(filters.apply(select(Invoice)), sort, direction)
    invoices = session.exec(statement.offset(offset).limit(limit)).all()
    today = date.today()
    return [_row(i, today) for i in invoices]


@router.get("/summary")
def summarise_invoices(filters: InvoiceFilters = Depends(), session: Session = Depends(get_session)):
    """Totals for exactly the rows the list would show (ignoring paging)."""
    invoices = find_invoices(session, filters)
    today = date.today()
    zero = Decimal(0)
    counted = [i for i in invoices if i.status != "cancelled"]

    def total(rows):
        return sum((i.total_czk or zero for i in rows), zero)

    paid = [i for i in counted if i.status == "paid"]
    open_ = [i for i in counted if i.status == "issued"]
    overdue = [i for i in open_ if i.due_date and i.due_date < today]
    # A payment dated before the invoice is a data-entry quirk; keep it out of the average.
    settled = [i for i in paid if i.paid_on and i.issue_date and i.paid_on >= i.issue_date]

    by_currency: dict = {}
    for invoice in counted:
        bucket = by_currency.setdefault(invoice.currency, {"currency": invoice.currency, "amount": zero,
                                                           "amount_czk": zero, "count": 0})
        bucket["amount"] += invoice.total or zero
        bucket["amount_czk"] += invoice.total_czk or zero
        bucket["count"] += 1

    dates = [i.issue_date for i in counted if i.issue_date]
    return {
        "count": len(invoices),
        "counted": len(counted),
        "cancelled_count": len(invoices) - len(counted),
        "total_czk": total(counted),
        "paid_czk": total(paid),
        "paid_count": len(paid),
        "open_czk": total(open_),
        "open_count": len(open_),
        "overdue_czk": total(overdue),
        "overdue_count": len(overdue),
        "draft_count": sum(1 for i in counted if i.status == "draft"),
        "average_czk": total(counted) / len(counted) if counted else zero,
        "largest_czk": max((i.total_czk or zero for i in counted), default=zero),
        "average_days_to_payment": (
            round(sum((i.paid_on - i.issue_date).days for i in settled) / len(settled), 1) if settled else None
        ),
        "client_count": len({i.contact_id or i.client_name for i in counted}),
        "first_issue_date": min(dates) if dates else None,
        "last_issue_date": max(dates) if dates else None,
        "currencies": sorted(by_currency.values(), key=lambda r: r["amount_czk"], reverse=True),
    }


@router.get("/facets")
def facets(session: Session = Depends(get_session)):
    """Values that actually occur, so filter pickers only offer real options."""
    rows = session.exec(select(Invoice.currency, Invoice.client_country_code, Invoice.contact_id,
                               Invoice.client_name, Invoice.issue_date)).all()
    clients: dict = {}
    for _, _, contact_id, name, _ in rows:
        key = contact_id or name
        if contact_id and key not in clients:
            clients[key] = {"contact_id": contact_id, "name": name}
    return {
        "currencies": sorted({r[0] for r in rows if r[0]}),
        "countries": sorted({r[1] for r in rows if r[1]}),
        "clients": sorted(clients.values(), key=lambda c: c["name"].lower()),
        "years": sorted({r[4].year for r in rows if r[4]}, reverse=True),
    }


@router.get("/years")
def list_years(session: Session = Depends(get_session)):
    years = sorted({d.year for d in session.exec(select(Invoice.issue_date)).all() if d}, reverse=True)
    return years


@router.post("")
def create_invoice(payload: InvoiceIn, session: Session = Depends(get_session)):
    profile = _profile(session)
    invoice = Invoice(issue_date=payload.issue_date, due_date=payload.issue_date)
    _apply(invoice, payload, profile, session, is_new=True)
    session.add(invoice)
    session.commit()
    session.refresh(invoice)
    items = session.exec(
        select(InvoiceItem).where(InvoiceItem.invoice_id == invoice.id).order_by(InvoiceItem.position)
    ).all()
    return _serialise(invoice, items)


@router.get("/{invoice_id}")
def get_invoice(invoice_id: int, session: Session = Depends(get_session)):
    invoice = session.get(Invoice, invoice_id)
    if invoice is None:
        raise HTTPException(404, "Invoice not found.")
    items = session.exec(
        select(InvoiceItem).where(InvoiceItem.invoice_id == invoice_id).order_by(InvoiceItem.position)
    ).all()
    return _serialise(invoice, items)


@router.put("/{invoice_id}")
def update_invoice(invoice_id: int, payload: InvoiceIn, session: Session = Depends(get_session)):
    invoice = session.get(Invoice, invoice_id)
    if invoice is None:
        raise HTTPException(404, "Invoice not found.")
    _apply(invoice, payload, _profile(session), session, is_new=False)
    session.add(invoice)
    session.commit()
    session.refresh(invoice)
    items = session.exec(
        select(InvoiceItem).where(InvoiceItem.invoice_id == invoice_id).order_by(InvoiceItem.position)
    ).all()
    return _serialise(invoice, items)


@router.post("/{invoice_id}/status")
def set_status(invoice_id: int, payload: StatusIn, session: Session = Depends(get_session)):
    invoice = session.get(Invoice, invoice_id)
    if invoice is None:
        raise HTTPException(404, "Invoice not found.")
    if payload.status not in VALID_STATUSES:
        raise HTTPException(400, f"Unknown status '{payload.status}'.")

    invoice.status = payload.status
    if payload.status == "paid":
        invoice.paid_on = payload.paid_on or date.today()
        invoice.paid_amount = payload.paid_amount if payload.paid_amount is not None else invoice.total
    elif payload.status in ("issued", "draft"):
        invoice.paid_on = None
        invoice.paid_amount = None
    invoice.updated_at = datetime.utcnow()
    session.add(invoice)
    session.commit()
    return {"ok": True, "status": invoice.status, "paid_on": invoice.paid_on}


@router.post("/{invoice_id}/duplicate")
def duplicate_invoice(invoice_id: int, session: Session = Depends(get_session)):
    source = session.get(Invoice, invoice_id)
    if source is None:
        raise HTTPException(404, "Invoice not found.")
    profile = _profile(session)

    today = date.today()
    numbering = next_invoice_number(session, today)
    due_days = (source.due_date - source.issue_date).days if source.due_date else profile.default_due_days

    clone = Invoice(**{
        **source.model_dump(exclude={"id", "number", "variable_symbol", "issue_date", "due_date",
                                     "status", "paid_on", "paid_amount", "created_at", "updated_at",
                                     "source", "import_filename", "import_confidence", "import_warnings"}),
        "number": numbering["number"],
        "variable_symbol": numbering["variable_symbol"],
        "issue_date": today,
        "due_date": today + timedelta(days=due_days),
        "status": "draft",
        "source": "manual",
    })
    session.add(clone)
    session.flush()

    for item in session.exec(
        select(InvoiceItem).where(InvoiceItem.invoice_id == invoice_id).order_by(InvoiceItem.position)
    ).all():
        session.add(InvoiceItem(**{**item.model_dump(exclude={"id", "invoice_id"}), "invoice_id": clone.id}))

    session.commit()
    session.refresh(clone)
    return {"id": clone.id, "number": clone.number}


@router.delete("/{invoice_id}")
def delete_invoice(invoice_id: int, session: Session = Depends(get_session)):
    invoice = session.get(Invoice, invoice_id)
    if invoice is None:
        raise HTTPException(404, "Invoice not found.")
    for item in session.exec(select(InvoiceItem).where(InvoiceItem.invoice_id == invoice_id)).all():
        session.delete(item)
    session.delete(invoice)
    session.commit()
    return {"ok": True}


@router.get("/{invoice_id}/pdf")
def invoice_pdf(invoice_id: int, lang: Optional[str] = None, download: bool = False,
                session: Session = Depends(get_session)):
    invoice, items, profile = _load_for_render(invoice_id, session)
    content = pdf_service.render_pdf(invoice, items, profile, lang)
    disposition = "attachment" if download else "inline"
    filename = pdf_service.safe_filename(invoice, profile)
    return Response(
        content=content,
        media_type="application/pdf",
        headers={"Content-Disposition": f'{disposition}; filename="{filename}"'},
    )


@router.get("/{invoice_id}/preview", response_class=HTMLResponse)
def invoice_preview(invoice_id: int, lang: Optional[str] = None, session: Session = Depends(get_session)):
    invoice, items, profile = _load_for_render(invoice_id, session)
    return HTMLResponse(pdf_service.render_html(invoice, items, profile, lang))


def _load_for_render(invoice_id: int, session: Session):
    invoice = session.get(Invoice, invoice_id)
    if invoice is None:
        raise HTTPException(404, "Invoice not found.")
    items = session.exec(
        select(InvoiceItem).where(InvoiceItem.invoice_id == invoice_id).order_by(InvoiceItem.position)
    ).all()
    return invoice, items, _profile(session)


def _apply(invoice: Invoice, payload: InvoiceIn, profile: CompanyProfile,
           session: Session, is_new: bool) -> None:
    """Fill an Invoice from the request, snapshotting client and bank details."""
    data = payload.model_dump()

    if is_new:
        if payload.number:
            clash = session.exec(select(Invoice).where(Invoice.number == payload.number)).first()
            if clash:
                raise HTTPException(409, f"Invoice number '{payload.number}' already exists.")
            invoice.number = payload.number
            invoice.variable_symbol = payload.variable_symbol or "".join(
                ch for ch in payload.number if ch.isdigit()
            )
        else:
            numbering = next_invoice_number(session, payload.issue_date)
            invoice.number = numbering["number"]
            invoice.variable_symbol = payload.variable_symbol or numbering["variable_symbol"]
    elif payload.number and payload.number != invoice.number:
        clash = session.exec(select(Invoice).where(Invoice.number == payload.number)).first()
        if clash and clash.id != invoice.id:
            raise HTTPException(409, f"Invoice number '{payload.number}' already exists.")
        invoice.number = payload.number
        if payload.variable_symbol is not None:
            invoice.variable_symbol = payload.variable_symbol

    if payload.variable_symbol is not None:
        invoice.variable_symbol = payload.variable_symbol

    invoice.order_number = payload.order_number
    invoice.issue_date = payload.issue_date
    invoice.due_date = payload.due_date or payload.issue_date + timedelta(days=profile.default_due_days)
    invoice.taxable_date = payload.taxable_date
    invoice.currency = (payload.currency or profile.default_currency).upper()
    invoice.language = payload.language or profile.default_language
    invoice.payment_method = payload.payment_method
    invoice.note = payload.note
    invoice.status = payload.status if payload.status in VALID_STATUSES else "issued"
    invoice.paid_on = payload.paid_on
    invoice.vat_mode = profile.vat_mode
    invoice.updated_at = datetime.utcnow()

    # ---- client snapshot ----
    contact: Optional[Contact] = session.get(Contact, payload.contact_id) if payload.contact_id else None
    invoice.contact_id = contact.id if contact else None
    if contact:
        invoice.client_name = data.get("client_name") or contact.name
        invoice.client_street = data.get("client_street") or contact.street
        invoice.client_street2 = data.get("client_street2") or contact.street2
        invoice.client_city = data.get("client_city") or contact.city
        invoice.client_zip = data.get("client_zip") or contact.zip
        invoice.client_country_code = (data.get("client_country_code") or contact.country_code or "CZ").upper()
        invoice.client_ico = data.get("client_ico") or contact.ico
        invoice.client_dic = data.get("client_dic") or contact.dic
        invoice.client_vat_id = data.get("client_vat_id") or contact.vat_id
    else:
        if not data.get("client_name"):
            raise HTTPException(400, "Pick a contact or provide a client name.")
        for field_name in ("client_name", "client_street", "client_street2", "client_city",
                           "client_zip", "client_ico", "client_dic", "client_vat_id"):
            setattr(invoice, field_name, data.get(field_name) or "")
        invoice.client_country_code = (data.get("client_country_code") or "CZ").upper()

    # ---- reverse charge ----
    country = invoice.client_country_code
    invoice.show_czk_total = payload.show_czk_total
    invoice.reverse_charge = bool(payload.reverse_charge) and country in EU_COUNTRIES and country != "CZ"

    # ---- bank snapshot ----
    account: Optional[BankAccount] = None
    if payload.bank_account_id:
        account = session.get(BankAccount, payload.bank_account_id)
    if account is None:
        account = session.exec(
            select(BankAccount).where(BankAccount.currency == invoice.currency,
                                      BankAccount.archived == False)  # noqa: E712
        ).first()
    if account is None:
        account = session.exec(
            select(BankAccount).where(BankAccount.is_default == True,  # noqa: E712
                                      BankAccount.archived == False)  # noqa: E712
        ).first()
    if account is None:
        account = session.exec(select(BankAccount).where(BankAccount.archived == False)).first()  # noqa: E712

    if account:
        invoice.bank_account_id = account.id
        invoice.bank_account_number = account.account_number
        invoice.bank_sort_code = account.sort_code
        invoice.bank_account_holder = account.account_holder
        invoice.bank_iban = account.iban or czech_iban(account.account_number)
        invoice.bank_bic = account.bic
        invoice.bank_name = account.bank_name

    # ---- items and totals ----
    if not is_new:
        for existing in session.exec(select(InvoiceItem).where(InvoiceItem.invoice_id == invoice.id)).all():
            session.delete(existing)
        session.flush()

    if is_new:
        session.add(invoice)
        session.flush()

    for position, item in enumerate(payload.items):
        session.add(InvoiceItem(
            invoice_id=invoice.id,
            position=position,
            name=item.name,
            quantity=item.quantity,
            unit=item.unit,
            unit_price=item.unit_price,
            vat_rate=item.vat_rate if profile.vat_mode == "payer" else Decimal(0),
            total=line_total(item.quantity, item.unit_price, invoice.currency),
        ))

    totals = compute_totals(payload.items, invoice.currency, profile.vat_mode, invoice.reverse_charge)
    invoice.subtotal = totals["subtotal"]
    invoice.vat_total = totals["vat_total"]
    invoice.total = totals["total"]

    # ---- CZK equivalent ----
    if invoice.currency == "CZK":
        invoice.exchange_rate = Decimal(1)
        invoice.total_czk = invoice.total
    else:
        rate = payload.exchange_rate or fx.rate_for(session, invoice.currency, invoice.issue_date)
        invoice.exchange_rate = Decimal(str(rate)) if rate else Decimal(1)
        invoice.total_czk = q(invoice.total * invoice.exchange_rate, "CZK")

    if invoice.status == "paid" and invoice.paid_on is None:
        invoice.paid_on = date.today()
    if invoice.status == "paid" and invoice.paid_amount is None:
        invoice.paid_amount = invoice.total
