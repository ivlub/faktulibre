"""Locale-aware number, date and money formatting for rendered documents."""
from datetime import date
from decimal import Decimal

from ..config import CURRENCY_SYMBOLS

SYMBOL_BEFORE = {"USD", "GBP"}
COMMA_DECIMAL = {"cs", "sk", "de", "pl"}
ZERO_DECIMAL = {"JPY", "HUF", "KRW"}


def format_number(value, language: str = "cs", decimals: int = 2) -> str:
    dec = Decimal(str(value or 0)).quantize(Decimal(1) if decimals == 0 else Decimal("0.01"))
    negative = dec < 0
    whole, _, frac = f"{abs(dec):.{decimals}f}".partition(".")

    groups = []
    while len(whole) > 3:
        groups.insert(0, whole[-3:])
        whole = whole[:-3]
    groups.insert(0, whole)

    if language in COMMA_DECIMAL:
        thousands, decimal_point = (" ", ",") if language in ("cs", "sk") else (".", ",")
    else:
        thousands, decimal_point = (",", ".")

    text = thousands.join(groups)
    if decimals and frac:
        text = f"{text}{decimal_point}{frac}"
    return f"-{text}" if negative else text


def format_money(value, currency: str = "CZK", language: str = "cs") -> str:
    currency = (currency or "CZK").upper()
    decimals = 0 if currency in ZERO_DECIMAL else 2
    number = format_number(value, language, decimals)
    symbol = CURRENCY_SYMBOLS.get(currency, currency)

    if language in ("cs", "sk"):
        return f"{number} {symbol}"
    if currency in SYMBOL_BEFORE:
        return f"{symbol}{number}"
    if language == "de":
        return f"{number} {symbol}"
    return f"{symbol} {number}" if symbol != currency else f"{number} {currency}"


def format_quantity(value, language: str = "cs") -> str:
    dec = Decimal(str(value or 0))
    if dec == dec.to_integral_value():
        return format_number(dec, language, 0)
    return format_number(dec, language, 2).rstrip("0").rstrip(",.")


_EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def format_date(value, language: str = "cs") -> str:
    if not value:
        return ""
    if isinstance(value, str):
        try:
            value = date.fromisoformat(value)
        except ValueError:
            return value
    if language in ("cs", "sk"):
        return f"{value.day}. {value.month}. {value.year}"
    if language == "de":
        return f"{value.day:02d}.{value.month:02d}.{value.year}"
    return f"{_EN_MONTHS[value.month - 1]} {value.day}, {value.year}"
