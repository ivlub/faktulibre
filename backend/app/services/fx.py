"""ČNB daily exchange rates, cached locally so reports stay stable offline."""
from datetime import date, timedelta
from decimal import Decimal
from typing import Optional

import httpx
from sqlmodel import Session, select

from ..models import ExchangeRate

CNB_URL = (
    "https://www.cnb.cz/cs/financni-trhy/devizovy-trh/kurzy-devizoveho-trhu/"
    "kurzy-devizoveho-trhu/denni_kurz.txt"
)


def _parse(text: str) -> dict:
    """Parse the fixed-width pipe format: země|měna|množství|kód|kurz."""
    rates = {}
    for line in text.splitlines()[2:]:
        parts = line.strip().split("|")
        if len(parts) != 5:
            continue
        _country, _name, amount, code, rate = parts
        try:
            rates[code.strip().upper()] = (
                Decimal(rate.strip().replace(",", ".")),
                int(amount.strip()),
            )
        except Exception:
            continue
    return rates


def fetch_day(session: Session, day: date, timeout: float = 8.0) -> dict:
    """Fetch and cache all rates for a given day. Returns {code: (rate, amount)}."""
    cached = session.exec(select(ExchangeRate).where(ExchangeRate.day == day)).all()
    if cached:
        return {r.currency: (r.rate, r.amount) for r in cached}

    try:
        response = httpx.get(CNB_URL, params={"date": day.strftime("%d.%m.%Y")}, timeout=timeout)
        response.raise_for_status()
        rates = _parse(response.text)
    except Exception:
        return {}

    for code, (rate, amount) in rates.items():
        session.add(ExchangeRate(day=day, currency=code, rate=rate, amount=amount))
    session.commit()
    return rates


def rate_for(session: Session, currency: str, day: Optional[date] = None) -> Optional[Decimal]:
    """CZK per 1 unit of `currency`, walking back up to 7 days over weekends/holidays."""
    currency = (currency or "").upper()
    if currency in ("", "CZK"):
        return Decimal(1)

    day = day or date.today()
    for offset in range(8):
        probe = day - timedelta(days=offset)
        rates = fetch_day(session, probe)
        if currency in rates:
            rate, amount = rates[currency]
            return rate / Decimal(amount or 1)
    return None
