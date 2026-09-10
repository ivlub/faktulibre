"""Money maths. Every amount is a Decimal and rounding happens in exactly one place."""
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable, Sequence

CENTS = Decimal("0.01")
# Currencies conventionally invoiced without decimal places.
ZERO_DECIMAL = {"JPY", "HUF", "KRW"}


def q(value, currency: str = "CZK") -> Decimal:
    """Round a value to the currency's smallest unit, half-up."""
    dec = Decimal(str(value or 0))
    if currency in ZERO_DECIMAL:
        return dec.quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return dec.quantize(CENTS, rounding=ROUND_HALF_UP)


def line_total(quantity, unit_price, currency: str = "CZK") -> Decimal:
    return q(Decimal(str(quantity or 0)) * Decimal(str(unit_price or 0)), currency)


def compute_totals(items: Sequence, currency: str, vat_mode: str, reverse_charge: bool) -> dict:
    """Return subtotal / vat_total / total for a set of line items.

    A non-VAT payer and any reverse-charge invoice both yield zero VAT; the
    difference is only what the PDF prints.
    """
    subtotal = Decimal(0)
    vat_total = Decimal(0)
    charges_vat = vat_mode == "payer" and not reverse_charge

    for item in items:
        quantity = getattr(item, "quantity", None)
        unit_price = getattr(item, "unit_price", None)
        if quantity is None:
            quantity = item.get("quantity", 1)          # type: ignore[union-attr]
            unit_price = item.get("unit_price", 0)      # type: ignore[union-attr]
            rate = item.get("vat_rate", 0)              # type: ignore[union-attr]
        else:
            rate = getattr(item, "vat_rate", 0)

        net = line_total(quantity, unit_price, currency)
        subtotal += net
        if charges_vat:
            vat_total += q(net * Decimal(str(rate or 0)) / Decimal(100), currency)

    subtotal = q(subtotal, currency)
    vat_total = q(vat_total, currency)
    return {"subtotal": subtotal, "vat_total": vat_total, "total": q(subtotal + vat_total, currency)}


def vat_breakdown(items: Iterable, currency: str) -> list:
    """Per-rate VAT recap, used on the PDF when the issuer is a VAT payer."""
    buckets: dict = {}
    for item in items:
        rate = Decimal(str(getattr(item, "vat_rate", 0) or 0))
        net = line_total(getattr(item, "quantity", 1), getattr(item, "unit_price", 0), currency)
        bucket = buckets.setdefault(rate, {"rate": rate, "base": Decimal(0), "vat": Decimal(0)})
        bucket["base"] += net
    for bucket in buckets.values():
        bucket["base"] = q(bucket["base"], currency)
        bucket["vat"] = q(bucket["base"] * bucket["rate"] / Decimal(100), currency)
        bucket["total"] = q(bucket["base"] + bucket["vat"], currency)
    return [buckets[k] for k in sorted(buckets, reverse=True)]
