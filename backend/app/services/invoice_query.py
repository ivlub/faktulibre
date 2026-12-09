"""One definition of "which invoices", shared by the list, its summary and the exports.

Every filter is optional and read-only; the same query string that drives the
invoice list can be handed to an export endpoint and yields the same rows.
"""
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import List, Optional

from sqlalchemy import func, not_
from sqlmodel import Session, or_, select

from ..config import EU_COUNTRIES
from ..models import Invoice, InvoiceItem

VALID_STATUSES = {"draft", "issued", "paid", "cancelled"}
REGIONS = {"domestic", "eu", "non_eu"}

SORTS = {
    "issue_date": Invoice.issue_date,
    "due_date": Invoice.due_date,
    "paid_on": Invoice.paid_on,
    "number": Invoice.number,
    "client": func.lower(Invoice.client_name),
    "total": Invoice.total,
    "total_czk": Invoice.total_czk,
    "status": Invoice.status,
}


def _split(value: Optional[str]) -> List[str]:
    return [part.strip() for part in (value or "").split(",") if part.strip()]


def _decimal(value: Optional[str]) -> Optional[Decimal]:
    if value is None or str(value).strip() == "":
        return None
    try:
        return Decimal(str(value).replace(" ", "").replace(",", "."))
    except InvalidOperation:
        return None


@dataclass
class InvoiceFilters:
    """FastAPI dependency: declare `filters: InvoiceFilters = Depends()`."""

    year: Optional[int] = None
    date_from: Optional[date] = None
    date_to: Optional[date] = None
    status: Optional[str] = None          # comma-separated; "overdue" and "open" are virtual
    contact_id: Optional[str] = None      # comma-separated ids
    currency: Optional[str] = None        # comma-separated codes
    country: Optional[str] = None         # comma-separated ISO codes
    region: Optional[str] = None          # domestic | eu | non_eu, comma-separated
    source: Optional[str] = None          # manual | imported
    reverse_charge: Optional[bool] = None
    min_czk: Optional[str] = None
    max_czk: Optional[str] = None
    q: Optional[str] = None               # number, client, reference, order no., IČO, note or line item

    def apply(self, statement):
        today = date.today()

        if self.year:
            statement = statement.where(
                Invoice.issue_date >= date(self.year, 1, 1), Invoice.issue_date <= date(self.year, 12, 31)
            )
        if self.date_from:
            statement = statement.where(Invoice.issue_date >= self.date_from)
        if self.date_to:
            statement = statement.where(Invoice.issue_date <= self.date_to)

        statuses = [s for s in _split(self.status) if s != "all"]
        if statuses:
            clauses = []
            for status in statuses:
                if status == "overdue":
                    clauses.append((Invoice.status == "issued") & (Invoice.due_date < today))
                elif status == "open":
                    clauses.append(Invoice.status == "issued")
                elif status == "issued_not_due":
                    clauses.append((Invoice.status == "issued") & (Invoice.due_date >= today))
                elif status in VALID_STATUSES:
                    clauses.append(Invoice.status == status)
            if clauses:
                statement = statement.where(or_(*clauses))

        contact_ids = [int(c) for c in _split(self.contact_id) if c.isdigit()]
        if contact_ids:
            statement = statement.where(Invoice.contact_id.in_(contact_ids))

        currencies = [c.upper() for c in _split(self.currency)]
        if currencies:
            statement = statement.where(Invoice.currency.in_(currencies))

        countries = [c.upper() for c in _split(self.country)]
        if countries:
            statement = statement.where(Invoice.client_country_code.in_(countries))

        regions = [r for r in _split(self.region) if r in REGIONS]
        if regions and len(regions) < len(REGIONS):
            eu_abroad = sorted(EU_COUNTRIES - {"CZ"})
            clauses = []
            if "domestic" in regions:
                clauses.append(or_(Invoice.client_country_code == "CZ", Invoice.client_country_code == ""))
            if "eu" in regions:
                clauses.append(Invoice.client_country_code.in_(eu_abroad))
            if "non_eu" in regions:
                clauses.append(not_(Invoice.client_country_code.in_(sorted(EU_COUNTRIES) + [""])))
            statement = statement.where(or_(*clauses))

        if self.source in ("manual", "imported"):
            statement = statement.where(Invoice.source == self.source)
        if self.reverse_charge is not None:
            statement = statement.where(Invoice.reverse_charge == self.reverse_charge)

        # Money columns go through the Money type decorator, so comparing
        # against a Decimal binds the same scaled integer that is stored.
        minimum, maximum = _decimal(self.min_czk), _decimal(self.max_czk)
        if minimum is not None:
            statement = statement.where(Invoice.total_czk >= minimum)
        if maximum is not None:
            statement = statement.where(Invoice.total_czk <= maximum)

        if self.q and self.q.strip():
            pattern = f"%{self.q.strip()}%"
            item_match = select(InvoiceItem.invoice_id).where(InvoiceItem.name.ilike(pattern))
            statement = statement.where(or_(
                Invoice.number.ilike(pattern), Invoice.client_name.ilike(pattern),
                Invoice.variable_symbol.ilike(pattern), Invoice.order_number.ilike(pattern),
                Invoice.client_ico.ilike(pattern), Invoice.client_vat_id.ilike(pattern),
                Invoice.note.ilike(pattern), Invoice.id.in_(item_match),
            ))
        return statement


def ordered(statement, sort: Optional[str], direction: Optional[str]):
    column = SORTS.get(sort or "issue_date", Invoice.issue_date)
    descending = (direction or "desc").lower() != "asc"
    primary = column.desc() if descending else column.asc()
    tiebreak = Invoice.id.desc() if descending else Invoice.id.asc()
    return statement.order_by(primary, tiebreak)


def find_invoices(session: Session, filters: InvoiceFilters,
                  sort: Optional[str] = None, direction: Optional[str] = None):
    return session.exec(ordered(filters.apply(select(Invoice)), sort, direction)).all()
