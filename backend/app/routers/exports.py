"""Data exports: CSV, Excel, a git-friendly JSON backup, and bulk PDFs."""
import csv
import io
import json
import zipfile
from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, Query, Response
from sqlmodel import Session, select

from ..db import get_session
from ..models import BankAccount, CompanyProfile, Contact, Invoice, InvoiceItem
from ..services import pdf as pdf_service

router = APIRouter(prefix="/api/exports", tags=["exports"])


def _filter(session: Session, year: Optional[int], status: Optional[str]):
    statement = select(Invoice)
    if year:
        statement = statement.where(
            Invoice.issue_date >= date(year, 1, 1), Invoice.issue_date <= date(year, 12, 31)
        )
    if status and status != "all":
        statement = statement.where(Invoice.status == status)
    return session.exec(statement.order_by(Invoice.issue_date, Invoice.number)).all()


def _stamp(prefix: str, year: Optional[int], suffix: str) -> str:
    scope = str(year) if year else "all"
    return f"{prefix}-{scope}-{date.today().isoformat()}.{suffix}"


COLUMNS = [
    ("number", "Invoice number"), ("issue_date", "Issued"), ("due_date", "Due"),
    ("paid_on", "Paid on"), ("status", "Status"), ("client_name", "Client"),
    ("client_ico", "Client reg. no."), ("client_vat_id", "Client VAT no."),
    ("client_country_code", "Country"), ("currency", "Currency"),
    ("subtotal", "Subtotal"), ("vat_total", "VAT"), ("total", "Total"),
    ("exchange_rate", "FX rate"), ("total_czk", "Total CZK"),
    ("reverse_charge", "Reverse charge"), ("variable_symbol", "Reference"),
    ("payment_method", "Payment method"), ("source", "Source"), ("note", "Note"),
]


@router.get("/invoices.csv")
def invoices_csv(year: Optional[int] = None, status: Optional[str] = None,
                 session: Session = Depends(get_session)):
    invoices = _filter(session, year, status)
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";", quoting=csv.QUOTE_MINIMAL)
    writer.writerow([label for _, label in COLUMNS])
    for invoice in invoices:
        writer.writerow([_plain(getattr(invoice, key)) for key, _ in COLUMNS])

    # BOM so Excel opens the UTF-8 file with Czech characters intact.
    payload = "﻿" + buffer.getvalue()
    return Response(
        content=payload.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{_stamp("invoices", year, "csv")}"'},
    )


@router.get("/invoices.xlsx")
def invoices_xlsx(year: Optional[int] = None, status: Optional[str] = None,
                  session: Session = Depends(get_session)):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    invoices = _filter(session, year, status)
    workbook = Workbook()

    header_font = Font(bold=True, color="FFFFFF")
    header_fill = PatternFill("solid", fgColor="2A78D6")

    def write_sheet(sheet, headers, rows):
        sheet.append(headers)
        for cell in sheet[1]:
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = Alignment(vertical="center")
        for row in rows:
            sheet.append(row)
        for index, header in enumerate(headers, start=1):
            longest = max([len(str(header))] + [len(str(r[index - 1])) for r in rows] or [0])
            sheet.column_dimensions[get_column_letter(index)].width = min(max(longest + 2, 10), 46)
        sheet.freeze_panes = "A2"

    sheet = workbook.active
    sheet.title = "Invoices"
    write_sheet(sheet, [label for _, label in COLUMNS],
                [[_excel(getattr(i, key)) for key, _ in COLUMNS] for i in invoices])

    ids = [i.id for i in invoices]
    items = session.exec(
        select(InvoiceItem).where(InvoiceItem.invoice_id.in_(ids)).order_by(InvoiceItem.invoice_id,
                                                                           InvoiceItem.position)
    ).all() if ids else []
    numbers = {i.id: i.number for i in invoices}
    currencies = {i.id: i.currency for i in invoices}
    write_sheet(workbook.create_sheet("Items"),
                ["Invoice number", "Position", "Description", "Quantity", "Unit",
                 "Unit price", "VAT %", "Line total", "Currency"],
                [[numbers.get(it.invoice_id, ""), it.position + 1, it.name,
                  _excel(it.quantity), it.unit, _excel(it.unit_price),
                  _excel(it.vat_rate), _excel(it.total), currencies.get(it.invoice_id, "")]
                 for it in items])

    by_year: dict = {}
    for invoice in invoices:
        bucket = by_year.setdefault(invoice.issue_date.year, {"revenue": Decimal(0), "count": 0})
        bucket["revenue"] += invoice.total_czk or Decimal(0)
        bucket["count"] += 1
    write_sheet(workbook.create_sheet("By year"),
                ["Year", "Invoices", "Revenue CZK"],
                [[y, b["count"], _excel(b["revenue"])] for y, b in sorted(by_year.items())])

    by_client: dict = {}
    for invoice in invoices:
        bucket = by_client.setdefault(invoice.client_name or "—", {"revenue": Decimal(0), "count": 0})
        bucket["revenue"] += invoice.total_czk or Decimal(0)
        bucket["count"] += 1
    write_sheet(workbook.create_sheet("By client"),
                ["Client", "Invoices", "Revenue CZK"],
                sorted([[name, b["count"], _excel(b["revenue"])] for name, b in by_client.items()],
                       key=lambda r: r[2], reverse=True))

    stream = io.BytesIO()
    workbook.save(stream)
    return Response(
        content=stream.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{_stamp("invoices", year, "xlsx")}"'},
    )


@router.get("/pdfs.zip")
def pdfs_zip(year: Optional[int] = None, status: Optional[str] = None,
             session: Session = Depends(get_session)):
    invoices = _filter(session, year, status)
    profile = session.get(CompanyProfile, 1)

    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
        failures = []
        for invoice in invoices:
            items = session.exec(
                select(InvoiceItem).where(InvoiceItem.invoice_id == invoice.id)
                .order_by(InvoiceItem.position)
            ).all()
            try:
                content = pdf_service.render_pdf(invoice, items, profile)
            except Exception as exc:
                failures.append(f"{invoice.number}: {exc}")
                continue
            folder = str(invoice.issue_date.year)
            archive.writestr(f"{folder}/{pdf_service.safe_filename(invoice.number)}", content)
        if failures:
            archive.writestr("_errors.txt", "\n".join(failures))

    return Response(
        content=stream.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{_stamp("invoice-pdfs", year, "zip")}"'},
    )


@router.get("/backup.json")
def backup_json(session: Session = Depends(get_session)):
    """Full database dump — the file to commit for a GitHub backup."""
    payload = {
        "format": "faktulibre-backup",
        "version": 1,
        "exported_at": datetime.utcnow().isoformat() + "Z",
        "profile": _dump(session.get(CompanyProfile, 1)),
        "bank_accounts": [_dump(a) for a in session.exec(select(BankAccount)).all()],
        "contacts": [_dump(c) for c in session.exec(select(Contact)).all()],
        "invoices": [
            {
                **_dump(invoice),
                "items": [_dump(item) for item in session.exec(
                    select(InvoiceItem).where(InvoiceItem.invoice_id == invoice.id)
                    .order_by(InvoiceItem.position)
                ).all()],
            }
            for invoice in session.exec(select(Invoice).order_by(Invoice.number)).all()
        ],
    }
    # sort_keys keeps the file diff-stable across exports.
    content = json.dumps(payload, indent=2, ensure_ascii=False, sort_keys=True, default=_plain)
    return Response(
        content=content.encode("utf-8"),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="faktulibre-backup-{date.today().isoformat()}.json"'},
    )


def _dump(row) -> dict:
    return {} if row is None else {k: _plain(v) for k, v in row.model_dump().items()}


def _plain(value):
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, bool):
        return "yes" if value else "no"
    return "" if value is None else value


def _excel(value):
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, bool):
        return "yes" if value else "no"
    return "" if value is None else value
