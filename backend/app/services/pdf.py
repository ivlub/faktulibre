"""Invoice PDF rendering: Jinja2 -> HTML -> WeasyPrint."""
from __future__ import annotations

import base64
import re
import unicodedata
from decimal import Decimal
from pathlib import Path
from typing import Optional

from jinja2 import Environment, FileSystemLoader, select_autoescape

from ..config import EU_COUNTRIES, LOGO_DIR, PDF_DIR, TEMPLATE_DIR
from .formatting import format_date, format_money, format_number, format_quantity
from .i18n import country_name, t
from .qr import payment_qr_svg
from .totals import vat_breakdown

_env = Environment(
    loader=FileSystemLoader(str(TEMPLATE_DIR)),
    autoescape=select_autoescape(["html", "xml"]),
)
_env.filters["money"] = format_money
_env.filters["number"] = format_number
_env.filters["quantity"] = format_quantity
_env.filters["date"] = format_date


def _slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9._-]+", "-", ascii_text).strip("-")


def safe_filename(invoice, profile=None) -> str:
    """Download name: '<issuer name>_<issue date>_<number>.pdf', ASCII-only."""
    parts = [
        _slug(getattr(profile, "name", "")),
        invoice.issue_date.isoformat() if invoice.issue_date else "",
        _slug(invoice.number) or "invoice",
    ]
    return "_".join(p for p in parts if p) + ".pdf"


def _logo_data_uri(profile) -> str:
    if not getattr(profile, "logo_filename", ""):
        return ""
    path = LOGO_DIR / profile.logo_filename
    if not path.exists():
        return ""
    suffix = path.suffix.lower()
    mime = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
            "svg": "image/svg+xml", "webp": "image/webp"}.get(suffix.lstrip("."), "image/png")
    return f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"


def build_context(invoice, items, profile, language: Optional[str] = None) -> dict:
    language = language or invoice.language or profile.default_language or "cs"
    strings = t(language)
    currency = invoice.currency or "CZK"

    is_vat_document = profile.vat_mode == "payer" and not invoice.reverse_charge
    client_country = (invoice.client_country_code or "").upper()

    qr = None
    if invoice.status != "cancelled":
        qr = payment_qr_svg(
            iban=invoice.bank_iban,
            amount=invoice.total,
            currency=currency,
            beneficiary=profile.name,
            variable_symbol=invoice.variable_symbol,
            message=f"{strings['invoice']} {invoice.number}",
            due=invoice.due_date.strftime("%Y%m%d") if invoice.due_date else None,
            bic=invoice.bank_bic,
        )

    payment_labels = {
        "bank": strings["bank_transfer"], "cash": strings["cash"],
        "card": strings["card"], "other": strings["other"],
    }

    exchange_note = ""
    if invoice.show_czk_total and currency != "CZK" and invoice.exchange_rate and invoice.exchange_rate != 1:
        exchange_note = strings["exchange_note"].format(
            rate=format_number(invoice.exchange_rate, language, 3),
            currency=currency,
            total=format_number(invoice.total_czk, language, 2),
        )

    return {
        "invoice": invoice,
        "items": items,
        "profile": profile,
        "t": strings,
        "lang": language,
        "currency": currency,
        "accent": profile.accent_color or "#2a78d6",
        "logo": _logo_data_uri(profile),
        "qr": qr,
        "is_vat_document": is_vat_document,
        "vat_rows": vat_breakdown(items, currency) if is_vat_document else [],
        "payment_label": payment_labels.get(invoice.payment_method, strings["bank_transfer"]),
        "exchange_note": exchange_note,
        "show_reverse_charge": invoice.reverse_charge and client_country in EU_COUNTRIES,
        "show_non_vat": profile.vat_mode == "none",
        "is_cross_border": bool(client_country) and client_country != (profile.country_code or "CZ").upper(),
        "country_name": country_name(client_country, language),
        "supplier_country_name": country_name(profile.country_code or "CZ", language),
        "show_quantity": any(
            (i.quantity or Decimal(0)) != 1 or (i.unit or "") for i in items
        ),
        "title": strings["invoice_tax"] if is_vat_document else strings["invoice"],
    }


def render_html(invoice, items, profile, language: Optional[str] = None) -> str:
    return _env.get_template("invoice.html").render(**build_context(invoice, items, profile, language))


def render_pdf(invoice, items, profile, language: Optional[str] = None) -> bytes:
    from weasyprint import HTML

    html = render_html(invoice, items, profile, language)
    return HTML(string=html, base_url=str(TEMPLATE_DIR)).write_pdf()


def write_pdf(invoice, items, profile, language: Optional[str] = None) -> Path:
    path = PDF_DIR / safe_filename(invoice.number)
    path.write_bytes(render_pdf(invoice, items, profile, language))
    return path
