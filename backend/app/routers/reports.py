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


def _median(values):
    values = sorted(values)
    if not values:
        return None
    middle = len(values) // 2
    return values[middle] if len(values) % 2 else (values[middle - 1] + values[middle]) / 2


def _client_profiles(invoices, today: date) -> dict:
    """All-time behaviour per client: cadence, payment habits, lifecycle."""
    grouped: dict = defaultdict(list)
    for invoice in invoices:
        if invoice.status in ("cancelled", "draft"):
            continue
        grouped[invoice.client_name or "—"].append(invoice)

    profiles = {}
    for name, rows in grouped.items():
        rows.sort(key=lambda i: i.issue_date)
        dates = [i.issue_date for i in rows]
        gaps = [(b - a).days for a, b in zip(dates, dates[1:]) if (b - a).days > 0]
        cadence = _median(gaps)
        first, last = dates[0], dates[-1]
        since_last = (today - last).days

        paid = [i for i in rows if i.status == "paid" and i.paid_on]
        to_pay = [(i.paid_on - i.issue_date).days for i in paid if i.paid_on >= i.issue_date]
        late = [(i.paid_on - i.due_date).days for i in paid if i.due_date and i.paid_on > i.due_date]
        open_ = [i for i in rows if i.status == "issued"]
        overdue = [i for i in open_ if i.due_date and i.due_date < today]

        if since_last > 365:
            lifecycle = "lost"
        elif (today - first).days <= 180:
            lifecycle = "new"
        elif len(rows) == 1:
            lifecycle = "one_off"
        elif cadence and since_last > max(2 * cadence, 60):
            lifecycle = "dormant"
        else:
            lifecycle = "active"

        yearly: dict = defaultdict(lambda: ZERO)
        for invoice in rows:
            yearly[invoice.issue_date.year] += invoice.total_czk or ZERO

        profiles[name] = {
            "first_invoice": first,
            "last_invoice": last,
            "days_since_last": since_last,
            "lifetime_czk": sum((i.total_czk or ZERO for i in rows), ZERO),
            "lifetime_count": len(rows),
            "cadence_days": round(cadence) if cadence else None,
            "average_days_to_payment": round(sum(to_pay) / len(to_pay), 1) if to_pay else None,
            "paid_late_count": len(late),
            "paid_count": len(paid),
            "average_days_late": round(sum(late) / len(late), 1) if late else None,
            "outstanding_czk": sum((i.total_czk or ZERO for i in open_), ZERO),
            "overdue_czk": sum((i.total_czk or ZERO for i in overdue), ZERO),
            "lifecycle": lifecycle,
            "yearly": [{"year": y, "revenue_czk": v} for y, v in sorted(yearly.items())],
        }
    return profiles


@router.get("/clients")
def clients(year: Optional[int] = None, limit: int = 20, session: Session = Depends(get_session)):
    invoices = _counted(session, year)
    total = sum((i.total_czk or ZERO for i in invoices), ZERO)
    profiles = _client_profiles(_counted(session), date.today())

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
            **{k: v for k, v in profiles.get(name, {}).items() if k != "last_invoice"},
            "client_name": name,
            "contact_id": bucket["contact_id"],
            "country_code": bucket["country_code"],
            "currencies": sorted(bucket["currencies"]),
            "revenue_czk": bucket["revenue_czk"],
            "invoice_count": bucket["invoice_count"],
            "average_invoice_czk": bucket["revenue_czk"] / bucket["invoice_count"] if bucket["invoice_count"] else ZERO,
            "last_invoice": bucket["last_invoice"],
            "share_pct": round(float(bucket["revenue_czk"] / total * 100), 1) if total else 0.0,
        }
        for name, bucket in buckets.items()
    ]
    rows.sort(key=lambda r: r["revenue_czk"], reverse=True)
    return rows[:limit] if limit > 0 else rows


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


def _month_index(day: date) -> int:
    return day.year * 12 + day.month - 1


def _month_key(index: int) -> str:
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


@router.get("/income")
def income(session: Session = Depends(get_session)):
    """How much is coming in per month: averages, run rate, cash vs. invoiced,
    seasonality and how dependent the income is on single clients.

    Drafts are left out — they haven't been issued. Months run from the first
    invoice to the current month, so empty months count towards the averages.
    """
    invoices = [i for i in _counted(session) if i.status != "draft" and i.issue_date]
    today = date.today()
    if not invoices:
        return {"has_data": False}

    invoiced: dict = defaultdict(lambda: ZERO)
    received: dict = defaultdict(lambda: ZERO)
    counts: dict = defaultdict(int)
    for invoice in invoices:
        index = _month_index(invoice.issue_date)
        invoiced[index] += invoice.total_czk or ZERO
        counts[index] += 1
        if invoice.status == "paid" and invoice.paid_on:
            received[_month_index(invoice.paid_on)] += invoice.total_czk or ZERO

    first = min(invoiced)
    current = _month_index(today)
    last = max(current, max(invoiced))
    span = list(range(first, last + 1))

    months = []
    for index in span:
        window = [invoiced[i] for i in range(max(first, index - 11), index + 1)]
        months.append({
            "month": _month_key(index),
            "invoiced_czk": invoiced[index],
            "received_czk": received[index],
            "invoice_count": counts[index],
            "rolling_12m_czk": sum(window, ZERO),
            "rolling_avg_czk": sum(window, ZERO) / len(window),
        })

    def average(indexes):
        indexes = list(indexes)
        return sum((invoiced[i] for i in indexes), ZERO) / len(indexes) if indexes else ZERO

    # Only completed months for the "typical month" figures — the running month
    # would drag every average down until it's over.
    complete = [i for i in span if i < current] or span
    values = sorted(invoiced[i] for i in complete)
    middle = len(values) // 2
    median = values[middle] if len(values) % 2 else (values[middle - 1] + values[middle]) / 2

    ttm = [i for i in range(current - 12, current) if i >= first]
    prev_ttm = [i for i in range(current - 24, current - 12) if i >= first]
    ttm_total = sum((invoiced[i] for i in ttm), ZERO)
    prev_ttm_total = sum((invoiced[i] for i in prev_ttm), ZERO)

    year_start = today.year * 12
    ytd_months = [i for i in range(max(year_start, first), current + 1)]
    ytd_total = sum((invoiced[i] for i in ytd_months), ZERO)
    ytd_complete = [i for i in ytd_months if i < current]
    ytd_avg = average(ytd_complete) if ytd_complete else average(ytd_months)
    remaining = 12 - len(ytd_complete)
    projection = sum((invoiced[i] for i in ytd_complete), ZERO) + ytd_avg * remaining
    last_year_same_period = sum(
        (invoiced[i - 12] for i in ytd_months if i - 12 >= first), ZERO)

    best = max(complete, key=lambda i: invoiced[i])
    worst = min(complete, key=lambda i: invoiced[i])
    empty_months = [i for i in complete if not invoiced[i]]

    # Seasonality: average per calendar month across all complete years of data.
    by_calendar: dict = defaultdict(list)
    for index in complete:
        by_calendar[index % 12 + 1].append(invoiced[index])
    seasonality = [
        {"month": m, "average_czk": (sum(by_calendar[m], ZERO) / len(by_calendar[m])) if by_calendar[m] else ZERO,
         "samples": len(by_calendar[m])}
        for m in range(1, 13)
    ]

    # Concentration over the trailing 12 months.
    by_client: dict = defaultdict(lambda: ZERO)
    for invoice in invoices:
        if current - 12 <= _month_index(invoice.issue_date) < current:
            by_client[invoice.client_name or "—"] += invoice.total_czk or ZERO
    ranked = sorted(by_client.items(), key=lambda kv: kv[1], reverse=True)
    running, clients_for_80 = ZERO, 0
    for _, amount in ranked:
        if ttm_total and running >= ttm_total * Decimal("0.8"):
            break
        running += amount
        clients_for_80 += 1

    # Payment behaviour.
    settled = [i for i in invoices if i.status == "paid" and i.paid_on and i.due_date]
    on_time = [i for i in settled if i.paid_on <= i.due_date]
    late_days = [(i.paid_on - i.due_date).days for i in settled if i.paid_on > i.due_date]

    issue_dates = sorted({i.issue_date for i in invoices})
    gaps = [(b - a).days for a, b in zip(issue_dates, issue_dates[1:])]

    return {
        "has_data": True,
        "first_month": _month_key(first),
        "months_active": len(complete),
        "average_month_czk": average(complete),
        "median_month_czk": median,
        "ttm_total_czk": ttm_total,
        "ttm_average_czk": ttm_total / 12 if ttm else ZERO,
        "ttm_months": len(ttm),
        "prev_ttm_total_czk": prev_ttm_total,
        "ttm_change_pct": _pct_change(ttm_total, prev_ttm_total) if len(prev_ttm) == 12 else None,
        "ytd_total_czk": ytd_total,
        "ytd_average_czk": ytd_avg,
        "ytd_last_year_czk": last_year_same_period,
        "ytd_change_pct": _pct_change(ytd_total, last_year_same_period),
        "year_projection_czk": projection,
        "best_month": {"month": _month_key(best), "invoiced_czk": invoiced[best]},
        "worst_month": {"month": _month_key(worst), "invoiced_czk": invoiced[worst]},
        "empty_month_count": len(empty_months),
        "top_client": ({"client_name": ranked[0][0], "share_pct": round(float(ranked[0][1] / ttm_total * 100), 1)}
                       if ranked and ttm_total else None),
        "clients_for_80_pct": clients_for_80,
        "ttm_client_count": len(ranked),
        "on_time_pct": round(len(on_time) / len(settled) * 100, 1) if settled else None,
        "average_days_late": round(sum(late_days) / len(late_days), 1) if late_days else None,
        "average_days_between_invoices": round(sum(gaps) / len(gaps), 1) if gaps else None,
        "months": months,
        "seasonality": seasonality,
    }


# Czech VAT registration threshold for a calendar year (in force since 2025).
# Crossing the upper limit makes you a VAT payer from the following day.
VAT_THRESHOLD_CZK = Decimal(2_000_000)
VAT_THRESHOLD_IMMEDIATE_CZK = Decimal(2_536_500)


def _fmt_czk(value: Decimal) -> str:
    return f"{int(round(value)):,}".replace(",", " ") + " CZK"


@router.get("/insights")
def insights(session: Session = Depends(get_session)):
    """Plain-language observations about the invoice book, most urgent first.

    Read-only: everything is derived on the fly from existing invoices.
    """
    from ..models import CompanyProfile

    today = date.today()
    year = today.year
    everything = _counted(session)
    issued = [i for i in everything if i.status != "draft" and i.issue_date]
    profiles = _client_profiles(everything, today)
    cards: list = []

    def add(kind: str, title: str, detail: str = "", link: Optional[str] = None, weight: int = 0):
        cards.append({"kind": kind, "title": title, "detail": detail, "link": link, "weight": weight})

    # ---- receivables ----
    open_ = [i for i in issued if i.status == "issued"]
    overdue = sorted((i for i in open_ if i.due_date and i.due_date < today), key=lambda i: i.due_date)
    if overdue:
        amount = sum((i.total_czk or ZERO for i in overdue), ZERO)
        oldest = overdue[0]
        add("bad", f"{len(overdue)} overdue invoice{'s' if len(overdue) != 1 else ''} · {_fmt_czk(amount)}",
            f"Oldest is {oldest.number} for {oldest.client_name}, {(today - oldest.due_date).days} days past due.",
            "/invoices?status=overdue", 100)
    due_soon = [i for i in open_ if i.due_date and 0 <= (i.due_date - today).days <= 7]
    if due_soon:
        amount = sum((i.total_czk or ZERO for i in due_soon), ZERO)
        add("info", f"{_fmt_czk(amount)} due within 7 days",
            ", ".join(f"{i.number} ({i.client_name})" for i in due_soon[:3]),
            "/invoices?status=issued_not_due&sort=due_date&dir=asc", 60)
    drafts = [i for i in everything if i.status == "draft"]
    if drafts:
        add("info", f"{len(drafts)} draft{'s' if len(drafts) != 1 else ''} not issued yet",
            "Drafts are left out of revenue until you issue them.", "/invoices?status=draft", 55)

    # ---- pace vs last year ----
    def through(day: date, y: int) -> Decimal:
        try:
            cutoff = day.replace(year=y)
        except ValueError:          # 29 Feb
            cutoff = day.replace(year=y, day=28)
        return sum((i.total_czk or ZERO for i in issued
                    if i.issue_date.year == y and i.issue_date <= cutoff), ZERO)

    ytd, last_ytd = through(today, year), through(today, year - 1)
    last_year_total = sum((i.total_czk or ZERO for i in issued if i.issue_date.year == year - 1), ZERO)
    change = _pct_change(ytd, last_ytd)
    if change is not None:
        if change >= 0:
            add("good", f"{year} is {change:.0f} % ahead of last year",
                f"{_fmt_czk(ytd)} so far vs {_fmt_czk(last_ytd)} by this date in {year - 1}.", "/reports", 50)
        else:
            add("warn", f"{year} is {abs(change):.0f} % behind last year",
                f"{_fmt_czk(ytd)} so far vs {_fmt_czk(last_ytd)} by this date in {year - 1}.", "/reports", 50)
    if last_year_total and ytd > last_year_total:
        add("good", f"Already past all of {year - 1}",
            f"{_fmt_czk(ytd)} invoiced in {year} vs {_fmt_czk(last_year_total)} in the whole of {year - 1}.",
            "/reports", 45)

    # ---- record month ----
    monthly: dict = defaultdict(lambda: ZERO)
    for invoice in issued:
        monthly[_month_index(invoice.issue_date)] += invoice.total_czk or ZERO
    current = _month_index(today)
    finished = {k: v for k, v in monthly.items() if k < current}
    if len(finished) >= 6:
        last_done = current - 1
        best_before = max((v for k, v in finished.items() if k < last_done), default=ZERO)
        if monthly.get(last_done, ZERO) > best_before > 0:
            add("good", f"Record month: {_month_key(last_done)}",
                f"{_fmt_czk(monthly[last_done])} — your best month so far "
                f"(previous best {_fmt_czk(best_before)}).", "/reports", 40)

    # ---- rhythm: nothing billed this month yet ----
    last_12 = [monthly.get(i, ZERO) for i in range(current - 12, current)]
    billed_months = sum(1 for v in last_12 if v)
    if billed_months >= 9 and not monthly.get(current) and today.day >= 20:
        add("warn", "Nothing invoiced this month yet",
            f"You billed in {billed_months} of the last 12 months.", "/invoices/new", 65)

    # ---- concentration ----
    ttm_by_client: dict = defaultdict(lambda: ZERO)
    for invoice in issued:
        if current - 12 <= _month_index(invoice.issue_date) < current:
            ttm_by_client[invoice.client_name or "—"] += invoice.total_czk or ZERO
    ttm_total = sum(ttm_by_client.values(), ZERO)
    if ttm_total:
        top_name, top_value = max(ttm_by_client.items(), key=lambda kv: kv[1])
        share = float(top_value / ttm_total * 100)
        if share >= 50:
            add("warn", f"{share:.0f} % of the last 12 months came from {top_name}",
                "A single client this large is a concentration risk if they pause or leave.",
                "/reports?tab=clients", 35)

    # ---- foreign currency exposure ----
    if ttm_total:
        foreign: dict = defaultdict(lambda: ZERO)
        for invoice in issued:
            if current - 12 <= _month_index(invoice.issue_date) < current and invoice.currency != "CZK":
                foreign[invoice.currency] += invoice.total_czk or ZERO
        foreign_total = sum(foreign.values(), ZERO)
        share = float(foreign_total / ttm_total * 100)
        if share >= 50:
            parts = ", ".join(f"{c} {float(v / ttm_total * 100):.0f} %"
                              for c, v in sorted(foreign.items(), key=lambda kv: kv[1], reverse=True))
            add("info", f"{share:.0f} % of recent income is in foreign currency",
                f"{parts}. Exchange-rate swings move your CZK income.", "/reports?tab=trends", 20)

    # ---- clients ----
    new_clients = sorted((n for n, p in profiles.items() if p["first_invoice"].year == year),
                         key=lambda n: profiles[n]["lifetime_czk"], reverse=True)
    if new_clients:
        add("good", f"{len(new_clients)} new client{'s' if len(new_clients) != 1 else ''} in {year}",
            ", ".join(new_clients[:4]) + ("…" if len(new_clients) > 4 else ""), "/reports?tab=clients", 30)

    dormant = sorted((n for n, p in profiles.items() if p["lifecycle"] == "dormant" and p["lifetime_count"] >= 3),
                     key=lambda n: profiles[n]["lifetime_czk"], reverse=True)
    for name in dormant[:3]:
        p = profiles[name]
        add("info", f"{name} has gone quiet",
            f"You usually invoice them every ~{p['cadence_days']} days; the last invoice was "
            f"{p['days_since_last']} days ago.", "/reports?tab=clients", 25)

    lost = []
    for name, p in profiles.items():
        last_year = next((r["revenue_czk"] for r in p["yearly"] if r["year"] == year - 1), ZERO)
        this_year = next((r["revenue_czk"] for r in p["yearly"] if r["year"] == year), ZERO)
        if last_year and not this_year:
            lost.append((name, last_year))
    if lost:
        lost.sort(key=lambda kv: kv[1], reverse=True)
        amount = sum((v for _, v in lost), ZERO)
        add("info", f"{len(lost)} client{'s' if len(lost) != 1 else ''} from {year - 1} not billed in {year}",
            f"{', '.join(n for n, _ in lost[:3])}{'…' if len(lost) > 3 else ''} — {_fmt_czk(amount)} last year.",
            "/reports?tab=compare", 22)

    slow = sorted(((n, p) for n, p in profiles.items()
                   if p["paid_count"] >= 2 and p["paid_late_count"] >= 2 and (p["average_days_late"] or 0) >= 7),
                  key=lambda kv: kv[1]["average_days_late"], reverse=True)
    if slow:
        name, p = slow[0]
        others = f" (+{len(slow) - 1} more)" if len(slow) > 1 else ""
        add("warn", f"{name} tends to pay late{others}",
            f"{p['paid_late_count']} of {p['paid_count']} invoices paid after the due date, "
            f"on average {p['average_days_late']:.0f} days late.", "/reports?tab=clients", 30)

    cards.sort(key=lambda c: c["weight"], reverse=True)

    # ---- VAT registration threshold (only for non-payers) ----
    profile = session.get(CompanyProfile, 1)
    vat = None
    if profile is None or profile.vat_mode != "payer":
        this_year = [i for i in issued if i.issue_date.year == year]
        turnover = sum((i.total_czk or ZERO for i in this_year), ZERO)
        domestic = sum((i.total_czk or ZERO for i in this_year
                        if (i.client_country_code or "CZ").upper() == "CZ"), ZERO)
        day_of_year = (today - date(year, 1, 1)).days + 1
        days_in_year = (date(year, 12, 31) - date(year, 1, 1)).days + 1
        projected = turnover / day_of_year * days_in_year if day_of_year else turnover
        vat = {
            "year": year,
            "threshold_czk": VAT_THRESHOLD_CZK,
            "immediate_threshold_czk": VAT_THRESHOLD_IMMEDIATE_CZK,
            "turnover_czk": turnover,
            "domestic_czk": domestic,
            "projected_czk": projected,
            "used_pct": round(float(turnover / VAT_THRESHOLD_CZK * 100), 1),
            "projected_pct": round(float(projected / VAT_THRESHOLD_CZK * 100), 1),
        }
        if turnover >= VAT_THRESHOLD_CZK * Decimal("0.8"):
            cards.insert(0, {
                "kind": "bad" if turnover >= VAT_THRESHOLD_CZK else "warn",
                "title": f"{vat['used_pct']:.0f} % of the VAT registration threshold used",
                "detail": f"{_fmt_czk(turnover)} invoiced in {year} vs the {_fmt_czk(VAT_THRESHOLD_CZK)} limit. "
                          "Check with your accountant which of it counts as turnover.",
                "link": None, "weight": 90,
            })

    return {"generated_on": today, "cards": cards, "vat_threshold": vat}
