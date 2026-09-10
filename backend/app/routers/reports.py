"""Analytics over the invoice book.

Every amount is aggregated in Python rather than with SQL SUM(): the Money
columns are stored as scaled integers and SUM() would bypass the type decoder.
Volumes here are small enough that this is both correct and fast.
"""
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from ..config import EU_COUNTRIES
from ..db import get_session
from ..models import Invoice

router = APIRouter(prefix="/api/reports", tags=["reports"])

ZERO = Decimal(0)


def _counted(session: Session, year: Optional[int] = None, include_cancelled: bool = False):
    statement = select(Invoice)
    if year:
        statement = statement.where(
            Invoice.issue_date >= date(year, 1, 1), Invoice.issue_date <= date(year, 12, 31)
        )
    invoices = session.exec(statement).all()
    if not include_cancelled:
        invoices = [i for i in invoices if i.status != "cancelled"]
    return invoices


def _pct_change(current: Decimal, previous: Decimal) -> Optional[float]:
    if not previous:
        return None
    return round(float((current - previous) / previous * 100), 1)


@router.get("/overview")
def overview(year: Optional[int] = None, session: Session = Depends(get_session)):
    invoices = _counted(session, year)
    today = date.today()

    revenue = sum((i.total_czk or ZERO for i in invoices), ZERO)
    paid = sum((i.total_czk or ZERO for i in invoices if i.status == "paid"), ZERO)
    outstanding = sum((i.total_czk or ZERO for i in invoices if i.status == "issued"), ZERO)
    overdue_invoices = [i for i in invoices if i.status == "issued" and i.due_date and i.due_date < today]
    overdue = sum((i.total_czk or ZERO for i in overdue_invoices), ZERO)

    settled = [i for i in invoices if i.status == "paid" and i.paid_on and i.issue_date]
    avg_days = (
        round(sum((i.paid_on - i.issue_date).days for i in settled) / len(settled), 1)
        if settled else None
    )

    previous = _counted(session, year - 1) if year else []
    previous_revenue = sum((i.total_czk or ZERO for i in previous), ZERO)

    return {
        "year": year,
        "revenue_czk": revenue,
        "paid_czk": paid,
        "outstanding_czk": outstanding,
        "overdue_czk": overdue,
        "overdue_count": len(overdue_invoices),
        "invoice_count": len(invoices),
        "client_count": len({i.contact_id or i.client_name for i in invoices}),
        "average_invoice_czk": (revenue / len(invoices)) if invoices else ZERO,
        "average_days_to_payment": avg_days,
        "previous_revenue_czk": previous_revenue,
        "revenue_change_pct": _pct_change(revenue, previous_revenue),
        "largest_invoice_czk": max((i.total_czk or ZERO for i in invoices), default=ZERO),
    }


@router.get("/yearly")
def yearly(session: Session = Depends(get_session)):
    invoices = _counted(session)
    buckets: dict = defaultdict(lambda: {"revenue_czk": ZERO, "invoice_count": 0, "clients": set()})

    for invoice in invoices:
        bucket = buckets[invoice.issue_date.year]
        bucket["revenue_czk"] += invoice.total_czk or ZERO
        bucket["invoice_count"] += 1
        bucket["clients"].add(invoice.contact_id or invoice.client_name)

    rows = []
    previous = None
    for year in sorted(buckets):
        bucket = buckets[year]
        revenue = bucket["revenue_czk"]
        rows.append({
            "year": year,
            "revenue_czk": revenue,
            "invoice_count": bucket["invoice_count"],
            "client_count": len(bucket["clients"]),
            "average_invoice_czk": revenue / bucket["invoice_count"] if bucket["invoice_count"] else ZERO,
            "change_pct": _pct_change(revenue, previous) if previous is not None else None,
        })
        previous = revenue
    return rows


@router.get("/monthly")
def monthly(years: Optional[str] = Query(None, description="Comma-separated, e.g. 2024,2025"),
            session: Session = Depends(get_session)):
    invoices = _counted(session)
    wanted = (
        {int(y) for y in years.split(",") if y.strip().isdigit()}
        if years else {i.issue_date.year for i in invoices}
    )

    buckets: dict = defaultdict(lambda: defaultdict(lambda: {"revenue_czk": ZERO, "invoice_count": 0}))
    for invoice in invoices:
        if invoice.issue_date.year not in wanted:
            continue
        cell = buckets[invoice.issue_date.year][invoice.issue_date.month]
        cell["revenue_czk"] += invoice.total_czk or ZERO
        cell["invoice_count"] += 1

    series = []
    for year in sorted(buckets):
        months = [
            {
                "month": month,
                "revenue_czk": buckets[year][month]["revenue_czk"],
                "invoice_count": buckets[year][month]["invoice_count"],
            }
            for month in range(1, 13)
        ]
        series.append({
            "year": year,
            "months": months,
            "total_czk": sum((m["revenue_czk"] for m in months), ZERO),
        })
    return series


@router.get("/clients")
def clients(year: Optional[int] = None, limit: int = 20, session: Session = Depends(get_session)):
    invoices = _counted(session, year)
    total = sum((i.total_czk or ZERO for i in invoices), ZERO)

    buckets: dict = defaultdict(lambda: {
        "revenue_czk": ZERO, "invoice_count": 0, "contact_id": None,
        "country_code": "", "currencies": set(), "last_invoice": None,
    })
    for invoice in invoices:
        bucket = buckets[invoice.client_name or "—"]
        bucket["revenue_czk"] += invoice.total_czk or ZERO
        bucket["invoice_count"] += 1
        bucket["contact_id"] = invoice.contact_id or bucket["contact_id"]
        bucket["country_code"] = invoice.client_country_code or bucket["country_code"]
        bucket["currencies"].add(invoice.currency)
        if bucket["last_invoice"] is None or invoice.issue_date > bucket["last_invoice"]:
            bucket["last_invoice"] = invoice.issue_date

    rows = [
        {
            "client_name": name,
            "contact_id": bucket["contact_id"],
            "country_code": bucket["country_code"],
            "currencies": sorted(bucket["currencies"]),
            "revenue_czk": bucket["revenue_czk"],
            "invoice_count": bucket["invoice_count"],
            "last_invoice": bucket["last_invoice"],
            "share_pct": round(float(bucket["revenue_czk"] / total * 100), 1) if total else 0.0,
        }
        for name, bucket in buckets.items()
    ]
    rows.sort(key=lambda r: r["revenue_czk"], reverse=True)
    return rows[:limit]


@router.get("/currencies")
def currencies(year: Optional[int] = None, session: Session = Depends(get_session)):
    invoices = _counted(session, year)
    total = sum((i.total_czk or ZERO for i in invoices), ZERO)

    buckets: dict = defaultdict(lambda: {"amount": ZERO, "amount_czk": ZERO, "invoice_count": 0})
    for invoice in invoices:
        bucket = buckets[invoice.currency or "CZK"]
        bucket["amount"] += invoice.total or ZERO
        bucket["amount_czk"] += invoice.total_czk or ZERO
        bucket["invoice_count"] += 1

    rows = [
        {"currency": code, **bucket,
         "share_pct": round(float(bucket["amount_czk"] / total * 100), 1) if total else 0.0}
        for code, bucket in buckets.items()
    ]
    rows.sort(key=lambda r: r["amount_czk"], reverse=True)
    return rows


@router.get("/regions")
def regions(year: Optional[int] = None, session: Session = Depends(get_session)):
    """Split revenue into domestic / EU / non-EU — the shape that matters for VAT."""
    invoices = _counted(session, year)
    buckets: dict = defaultdict(lambda: {"revenue_czk": ZERO, "invoice_count": 0})

    for invoice in invoices:
        country = (invoice.client_country_code or "CZ").upper()
        key = "domestic" if country == "CZ" else ("eu" if country in EU_COUNTRIES else "non_eu")
        buckets[key]["revenue_czk"] += invoice.total_czk or ZERO
        buckets[key]["invoice_count"] += 1

    return {key: buckets.get(key, {"revenue_czk": ZERO, "invoice_count": 0})
            for key in ("domestic", "eu", "non_eu")}


@router.get("/aging")
def aging(session: Session = Depends(get_session)):
    """Outstanding receivables bucketed by how overdue they are."""
    today = date.today()
    open_invoices = [i for i in _counted(session) if i.status == "issued"]

    buckets = {"not_due": ZERO, "d1_30": ZERO, "d31_60": ZERO, "d61_90": ZERO, "d90_plus": ZERO}
    rows = []
    for invoice in open_invoices:
        days = (today - invoice.due_date).days if invoice.due_date else 0
        key = ("not_due" if days <= 0 else "d1_30" if days <= 30 else
               "d31_60" if days <= 60 else "d61_90" if days <= 90 else "d90_plus")
        buckets[key] += invoice.total_czk or ZERO
        rows.append({
            "id": invoice.id, "number": invoice.number, "client_name": invoice.client_name,
            "due_date": invoice.due_date, "days_overdue": max(days, 0),
            "total": invoice.total, "currency": invoice.currency, "total_czk": invoice.total_czk,
        })
    rows.sort(key=lambda r: r["days_overdue"], reverse=True)
    return {"buckets": buckets, "invoices": rows}


@router.get("/compare")
def compare(year_a: int, year_b: int, session: Session = Depends(get_session)):
    """Side-by-side of two years, including which clients moved."""
    def summarise(year: int):
        invoices = _counted(session, year)
        by_client: dict = defaultdict(lambda: ZERO)
        for invoice in invoices:
            by_client[invoice.client_name or "—"] += invoice.total_czk or ZERO
        return {
            "year": year,
            "revenue_czk": sum((i.total_czk or ZERO for i in invoices), ZERO),
            "invoice_count": len(invoices),
            "clients": by_client,
        }

    a, b = summarise(year_a), summarise(year_b)
    names = sorted(set(a["clients"]) | set(b["clients"]))
    client_rows = [
        {
            "client_name": name,
            "a_czk": a["clients"].get(name, ZERO),
            "b_czk": b["clients"].get(name, ZERO),
            "delta_czk": b["clients"].get(name, ZERO) - a["clients"].get(name, ZERO),
            "change_pct": _pct_change(b["clients"].get(name, ZERO), a["clients"].get(name, ZERO)),
        }
        for name in names
    ]
    client_rows.sort(key=lambda r: r["delta_czk"], reverse=True)

    return {
        "a": {k: v for k, v in a.items() if k != "clients"},
        "b": {k: v for k, v in b.items() if k != "clients"},
        "revenue_delta_czk": b["revenue_czk"] - a["revenue_czk"],
        "revenue_change_pct": _pct_change(b["revenue_czk"], a["revenue_czk"]),
        "clients": client_rows,
    }
