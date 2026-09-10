"""Parser for invoice PDFs exported from Fakturoid.

The layout is a fixed two-column A4 grid, so parsing is anchored on word
coordinates and field labels rather than on loose regexes over flattened text.
Both the Czech and English templates are supported, in any currency.

Nothing here writes to the database: `parse_pdf` returns a plain dict plus
warnings and a confidence score, and the caller decides what to keep.
"""
from __future__ import annotations

import hashlib
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

import pdfplumber

# Boundary between the supplier column and the customer column on the A4 grid.
COLUMN_SPLIT = 316.0
LINE_TOLERANCE = 3.0

COUNTRY_BY_NAME = {
    "czech republic": "CZ", "česká republika": "CZ", "ceska republika": "CZ",
    "slovakia": "SK", "slovensko": "SK", "slovenská republika": "SK",
    "netherlands": "NL", "nizozemsko": "NL", "germany": "DE", "německo": "DE",
    "austria": "AT", "rakousko": "AT", "poland": "PL", "polsko": "PL",
    "united states of america": "US", "united states": "US", "usa": "US",
    "spojené státy americké": "US", "united kingdom": "GB", "velká británie": "GB",
    "france": "FR", "francie": "FR", "italy": "IT", "itálie": "IT",
    "spain": "ES", "španělsko": "ES", "belgium": "BE", "belgie": "BE",
    "ireland": "IE", "irsko": "IE", "sweden": "SE", "švédsko": "SE",
    "denmark": "DK", "dánsko": "DK", "finland": "FI", "finsko": "FI",
    "portugal": "PT", "portugalsko": "PT", "hungary": "HU", "maďarsko": "HU",
    "romania": "RO", "rumunsko": "RO", "bulgaria": "BG", "bulharsko": "BG",
    "croatia": "HR", "chorvatsko": "HR", "slovenia": "SI", "slovinsko": "SI",
    "estonia": "EE", "estonsko": "EE", "latvia": "LV", "lotyšsko": "LV",
    "lithuania": "LT", "litva": "LT", "luxembourg": "LU", "lucembursko": "LU",
    "greece": "GR", "řecko": "GR", "cyprus": "CY", "kypr": "CY",
    "malta": "MT", "switzerland": "CH", "švýcarsko": "CH",
    "canada": "CA", "kanada": "CA", "australia": "AU", "austrálie": "AU",
    "norway": "NO", "norsko": "NO", "ukraine": "UA", "ukrajina": "UA",
}

CURRENCY_BY_SYMBOL = {"€": "EUR", "$": "USD", "£": "GBP", "kč": "CZK", "czk": "CZK", "zł": "PLN"}

# label -> canonical field, per template language
LEFT_LABELS = {
    "bankovní účet": "bank_account", "bank account": "bank_account",
    "variabilní symbol": "variable_symbol", "reference": "variable_symbol",
    "způsob platby": "payment_method", "payment method": "payment_method",
    "iban": "iban", "iban:": "iban",
    "swift/bic": "bic", "bic/swift": "bic", "swift": "bic", "bic": "bic",
    "číslo objednávky": "order_number", "order number": "order_number",
}
RIGHT_LABELS = {
    "datum vystavení": "issue_date", "issued on": "issue_date", "date of issue": "issue_date",
    "datum splatnosti": "due_date", "due on": "due_date", "due date": "due_date",
    "datum zdanitelného plnění": "taxable_date", "date of taxable supply": "taxable_date",
    "datum uskutečnění": "taxable_date",
}

ITEM_HEADER_TOKENS = {
    "cena za mj", "celkem", "unit price", "total", "price", "cena", "množství",
    "popis", "označení dodávky", "description", "qty",
}
TOTAL_ROW_TOKENS = {"sumář", "amounts", "celkem k úhradě", "total due", "k úhradě"}

_NOISE_WORDS = {"obsah", "in", "invoice", "faktura"}

# Footer boilerplate Fakturoid prints on every invoice. It is reproduced from
# the issuer's own profile when rendering, so importing it as a per-invoice
# note would print it twice.
_BOILERPLATE = (
    "zapsana v zivnostenskem rejstriku",
    "zapsany v zivnostenskem rejstriku",
    "registered in the czech trade register",
    "neplatce dph",
    "not vat registered",
    "not registered for vat",
    "fakturoid.cz",
    "vyrobil robot",
    "created by robot",
)


def _fold(text: str) -> str:
    """Lowercase and strip diacritics for tolerant label matching."""
    normalized = unicodedata.normalize("NFKD", (text or "").lower())
    return "".join(c for c in normalized if not unicodedata.combining(c)).strip()


# The tables above are written with natural diacritics for readability; every
# lookup happens against folded text, so fold the keys once here.
LEFT_LABELS = {_fold(k): v for k, v in LEFT_LABELS.items()}
RIGHT_LABELS = {_fold(k): v for k, v in RIGHT_LABELS.items()}
ITEM_HEADER_TOKENS = {_fold(t) for t in ITEM_HEADER_TOKENS}
TOTAL_ROW_TOKENS = {_fold(t) for t in TOTAL_ROW_TOKENS}
COUNTRY_BY_NAME = {_fold(k): v for k, v in COUNTRY_BY_NAME.items()}


def parse_amount(text: str) -> Optional[Decimal]:
    """Parse both '25 000,00 Kč' and '$ 1,344.00' without knowing the locale."""
    if not text:
        return None
    cleaned = re.sub(r"[^\d,.\-]", "", text.replace(" ", ""))
    cleaned = re.sub(r"[.,]$", "", cleaned)
    if not re.search(r"\d", cleaned):
        return None

    if "," in cleaned and "." in cleaned:
        if cleaned.rfind(",") > cleaned.rfind("."):
            cleaned = cleaned.replace(".", "").replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")
    elif "," in cleaned:
        cleaned = cleaned.replace(",", ".") if re.search(r",\d{1,2}$", cleaned) else cleaned.replace(",", "")
    elif cleaned.count(".") > 1:
        cleaned = cleaned.replace(".", "")
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


_CS_DATE = re.compile(r"(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})")
_ISO_DATE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")
_EN_MONTHS = {m.lower(): i for i, m in enumerate(
    ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], start=1)}


def parse_date(text: str) -> Optional[date]:
    if not text:
        return None
    text = text.strip()

    match = _CS_DATE.search(text)
    if match:
        day, month, year = (int(g) for g in match.groups())
        try:
            return date(year, month, day)
        except ValueError:
            return None

    match = _ISO_DATE.search(text)
    if match:
        year, month, day = (int(g) for g in match.groups())
        try:
            return date(year, month, day)
        except ValueError:
            return None

    match = re.search(r"([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})", text)
    if match:
        month = _EN_MONTHS.get(match.group(1)[:3].lower())
        if month:
            try:
                return date(int(match.group(3)), month, int(match.group(2)))
            except ValueError:
                return None
    for fmt in ("%d.%m.%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


@dataclass
class Line:
    top: float
    words: List[dict]

    def text(self, x_min: float = -1e9, x_max: float = 1e9) -> str:
        picked = [w for w in self.words if x_min <= w["x0"] < x_max]
        return " ".join(w["text"] for w in sorted(picked, key=lambda w: w["x0"])).strip()

    def left(self) -> str:
        return self.text(x_max=COLUMN_SPLIT)

    def right(self) -> str:
        return self.text(x_min=COLUMN_SPLIT)


@dataclass
class ParseResult:
    data: Dict[str, Any] = field(default_factory=dict)
    warnings: List[str] = field(default_factory=list)
    # Informational remarks that do not call the parse into question.
    notes: List[str] = field(default_factory=list)
    confidence: float = 0.0
    text_hash: str = ""
    raw_text: str = ""


def _lines(words: Sequence[dict]) -> List[Line]:
    buckets: List[Line] = []
    for word in sorted(words, key=lambda w: (w["top"], w["x0"])):
        for line in buckets:
            if abs(line.top - word["top"]) <= LINE_TOLERANCE:
                line.words.append(word)
                break
        else:
            buckets.append(Line(top=word["top"], words=[word]))
    for line in buckets:
        line.words.sort(key=lambda w: w["x0"])
    return sorted(buckets, key=lambda line: line.top)


def _split_zip_city(text: str, country_hint: str = "") -> tuple:
    """Handle glued ZIP/city pairs: '110 00Praha - Nové Město', '201 21Springfield VA'."""
    text = text.strip()
    match = re.match(r"^(\d{3}\s?\d{2})\s*(.*)$", text)
    if match:
        return match.group(1).strip(), match.group(2).strip()
    match = re.match(r"^(\d{4}\s?[A-Z]{2})\s+(.*)$", text)      # NL 1016 EA Amsterdam
    if match:
        return match.group(1).strip(), match.group(2).strip()
    match = re.match(r"^(\d{5}(?:-\d{4})?)\s+(.*)$", text)      # US ZIP
    if match:
        return match.group(1).strip(), match.group(2).strip()
    match = re.match(r"^([A-Z]{1,2}\d[\dA-Z]?\s*\d[A-Z]{2})\s+(.*)$", text, re.I)  # UK
    if match:
        return match.group(1).strip(), match.group(2).strip()
    return "", text


def _parse_party(block: List[str]) -> dict:
    """Turn a supplier/customer address block into structured fields."""
    out = {
        "name": "", "street": "", "street2": "", "zip": "", "city": "",
        "country_code": "", "country_name": "", "ico": "", "dic": "", "vat_id": "",
    }
    address_lines: List[str] = []

    for raw in block:
        line = raw.strip()
        if not line:
            continue
        folded = _fold(line)

        match = re.match(r"^(?:ico|reg\.?\s*no\.?|company\s*id|id\s*no\.?)[:\s]+(\S+)", folded)
        if match:
            out["ico"] = match.group(1).upper()
            continue
        match = re.match(r"^(?:dic|vat\s*(?:id|no\.?|number)?|tax\s*id)[:\s]+(\S+)", folded)
        if match:
            value = match.group(1).upper()
            out["dic"] = out["dic"] or value
            out["vat_id"] = out["vat_id"] or value
            continue
        if folded in ("neplatce dph", "not vat registered", "not registered for vat"):
            continue
        if not out["name"]:
            out["name"] = line
            continue
        address_lines.append(line)

    for line in address_lines:
        country = COUNTRY_BY_NAME.get(_fold(line))
        if country:
            out["country_code"], out["country_name"] = country, line
            continue
        zip_code, city = _split_zip_city(line)
        if zip_code and not out["zip"]:
            out["zip"], out["city"] = zip_code, city
            continue
        if not out["street"]:
            out["street"] = line
        elif not out["street2"]:
            out["street2"] = line

    if not out["country_code"]:
        out["country_code"] = "CZ" if re.match(r"^\d{3}\s?\d{2}$", out["zip"] or "") else ""
    return out


def _detect_currency(lines: List[Line]) -> str:
    for line in lines:
        match = re.search(r"1\s*([A-Z]{3})\s*\)", line.text())
        if match:
            return match.group(1)
    for line in reversed(lines):
        folded = _fold(line.text())
        if any(token in folded for token in TOTAL_ROW_TOKENS):
            for symbol, code in CURRENCY_BY_SYMBOL.items():
                if symbol in line.text().lower():
                    return code
    for line in lines:
        for symbol, code in CURRENCY_BY_SYMBOL.items():
            if symbol in line.text().lower():
                return code
    return "CZK"


def parse_pdf(path: Path) -> ParseResult:
    result = ParseResult()
    data: Dict[str, Any] = {}

    with pdfplumber.open(str(path)) as pdf:
        pages = pdf.pages
        words: List[dict] = []
        raw_pages: List[str] = []
        for index, page in enumerate(pages):
            raw_pages.append(page.extract_text() or "")
            if index == 0:
                # Drop the rotated spine glyphs Fakturoid parks in the left margin.
                words = [w for w in page.extract_words()
                         if not (w["x0"] < 27 and _fold(w["text"]) in _NOISE_WORDS)]
        item_words = list(words)
        for page in pages[1:]:
            item_words.extend(page.extract_words())

    raw_text = "\n".join(raw_pages)
    result.raw_text = raw_text
    result.text_hash = hashlib.sha1(raw_text.encode("utf-8")).hexdigest()
    lines = _lines(words)
    if not lines:
        result.warnings.append("No extractable text — the PDF is probably a scan.")
        return result

    folded_all = _fold(raw_text)
    language = "cs" if ("dodavatel" in folded_all or "odberatel" in folded_all) else "en"
    data["language"] = language

    # ---- invoice number -------------------------------------------------
    for line in lines[:6]:
        match = re.search(r"(?:faktura|invoice)\s+[-–]?\s*([A-Za-z0-9][\w\-/.]*)", line.text(), re.I)
        if match:
            data["number"] = match.group(1).strip()
            break
    if not data.get("number"):
        match = re.search(r"(\d{4}[-/]\d{1,4})", raw_text)
        if match:
            data["number"] = match.group(1)
            result.warnings.append("Invoice number recovered from body text, not the heading.")
        else:
            result.warnings.append("Invoice number not found.")

    # ---- party blocks ---------------------------------------------------
    header_y = next(
        (line.top for line in lines
         if any(t in _fold(line.text()) for t in ("dodavatel", "supplier"))),
        None,
    )
    meta_y = next(
        (line.top for line in lines
         if any(_fold(line.left()).startswith(k) for k in
                ("bankovni ucet", "bank account", "variabilni symbol", "reference", "iban"))),
        None,
    )
    if header_y is not None:
        upper = header_y + 8
        lower = meta_y - 6 if meta_y else header_y + 150
        block = [line for line in lines if upper <= line.top < lower]
        supplier_block = [line.left() for line in block if line.left()]
        customer_block = [line.right() for line in block if line.right()]
        data["supplier"] = _parse_party(supplier_block)
        data["client"] = _parse_party(customer_block)
        if not data["client"].get("name"):
            result.warnings.append("Customer name not found.")
    else:
        result.warnings.append("Supplier/customer block not found.")
        data["supplier"], data["client"] = _parse_party([]), _parse_party([])

    # ---- labelled meta fields ------------------------------------------
    meta: Dict[str, str] = {}
    for line in lines:
        for side, labels in (("left", LEFT_LABELS), ("right", RIGHT_LABELS)):
            text = line.left() if side == "left" else line.right()
            if not text:
                continue
            folded = _fold(text)
            for label, field_name in labels.items():
                if folded.startswith(label):
                    value = text[len(label):].strip(" :\t")
                    if value and field_name not in meta:
                        meta[field_name] = value
                    break

    data["issue_date"] = parse_date(meta.get("issue_date", ""))
    data["due_date"] = parse_date(meta.get("due_date", ""))
    data["taxable_date"] = parse_date(meta.get("taxable_date", ""))
    if not data["issue_date"]:
        result.warnings.append("Issue date not found.")

    data["variable_symbol"] = re.sub(r"\D", "", meta.get("variable_symbol", ""))
    data["order_number"] = meta.get("order_number", "")

    bank_raw = meta.get("bank_account", "").strip()
    data["bank_account_number"] = "" if bank_raw in ("–", "-", "—") else bank_raw
    iban_match = re.search(r"\b([A-Z]{2}\d{2}[A-Z0-9]{10,30})\b", raw_text.replace(" ", ""))
    data["bank_iban"] = meta.get("iban", "").replace(" ", "") or (iban_match.group(1) if iban_match else "")
    bic_match = re.search(r"\b([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b", meta.get("bic", ""))
    data["bank_bic"] = bic_match.group(1) if bic_match else meta.get("bic", "").strip()

    method = _fold(meta.get("payment_method", ""))
    data["payment_method"] = (
        "bank" if any(t in method for t in ("prevod", "bank", "transfer"))
        else "cash" if any(t in method for t in ("hotov", "cash"))
        else "card" if any(t in method for t in ("kart", "card"))
        else "bank"
    )

    currency = _detect_currency(lines)
    data["currency"] = currency

    # ---- totals ---------------------------------------------------------
    total_line = next(
        (line for line in lines if any(t in _fold(line.text()) for t in TOTAL_ROW_TOKENS)), None
    )
    total_value: Optional[Decimal] = None
    if total_line is not None:
        candidates = [w for w in total_line.words if w["x0"] > COLUMN_SPLIT]
        joined = " ".join(w["text"] for w in candidates)
        total_value = parse_amount(joined)
        if total_value is None:
            nearby = [l for l in lines if 0 < l.top - total_line.top < 14]
            for line in nearby:
                total_value = parse_amount(line.text(x_min=COLUMN_SPLIT))
                if total_value is not None:
                    break
    if total_value is None:
        total_value = _fallback_total(lines, currency)
        if total_value is None:
            result.warnings.append("Total amount not found.")
        else:
            result.notes.append("Total read from the summary row (this template has no total label).")
    data["total"] = total_value

    # ---- CZK equivalent and exchange rate -------------------------------
    rate_match = re.search(r"([\d\s.,]+)\s*CZK\s*/\s*1\s*([A-Z]{3})", raw_text)
    if rate_match:
        data["exchange_rate"] = parse_amount(rate_match.group(1))
    czk_match = re.search(r"([\d][\d\s.,]*)\s*CZK\b", raw_text)
    if czk_match and currency != "CZK":
        data["total_czk"] = parse_amount(czk_match.group(1))

    # ---- line items -----------------------------------------------------
    data["items"] = _parse_items(_lines(item_words), total_line, currency, result)

    # ---- notes ----------------------------------------------------------
    notes = []
    for line in lines:
        text = line.text()
        folded = _fold(text)
        if any(marker in folded for marker in _BOILERPLATE):
            continue
        if line.top > 700 and text:
            notes.append(text)
    data["note"] = " ".join(notes).strip()
    data["reverse_charge"] = any(
        token in folded_all for token in
        ("reverse charge", "prenesena danova povinnost", "dan odvede zakaznik")
    )

    result.data = data
    result.confidence = _score(data, result.warnings)
    return result


def _fallback_total(lines: List[Line], currency: str) -> Optional[Decimal]:
    """Older templates print the grand total as a bare right-aligned amount.

    Look for the first line below the item table made up purely of right-hand
    numerals, skipping the CZK-equivalent and exchange-rate lines that follow it
    on foreign-currency invoices.
    """
    header_top = None
    for line in lines:
        folded = _fold(line.text())
        if line.top > 250 and any(t in folded for t in ("cena", "price", "celkem", "total")):
            header_top = line.top
            break
    if header_top is None:
        return None

    for line in lines:
        if line.top <= header_top + 10 or line.top > 700:
            continue
        if any(w["x0"] < 400 for w in line.words):
            continue
        text = line.text()
        folded = _fold(text)
        if "exch" in folded or "kurz" in folded:
            continue
        if currency != "CZK" and re.search(r"\bczk\b", folded):
            continue
        value = parse_amount(text)
        if value is not None and value != 0:
            return value
    return None


def _parse_items(lines: List[Line], total_line: Optional[Line],
                 currency: str, result: ParseResult) -> List[dict]:
    header = None
    for line in lines:
        folded = _fold(line.text())
        if any(token in folded for token in ("cena za mj", "unit price")) or folded.endswith(("celkem", "total", "price", "cena")):
            if line.top > 250:
                header = line
                break
    if header is None:
        result.warnings.append("Item table header not found — items may be incomplete.")
        return []

    stop = total_line.top if total_line is not None else 1e9
    body = [l for l in lines if header.top + 6 < l.top < stop - 2]

    items: List[dict] = []
    for line in body:
        text = line.text()
        if not text or _fold(text) in ("qr platba", "qr payment"):
            continue

        # Numeric columns live on the right; the description is everything left of them.
        numeric = [w for w in line.words if w["x0"] > 380 and re.search(r"\d", w["text"])]
        described = [w for w in line.words if w["x0"] <= 380]
        if not described:
            continue

        amounts: List[Decimal] = []
        buffer: List[str] = []
        last_x: Optional[float] = None
        for word in sorted(numeric, key=lambda w: w["x0"]):
            if last_x is not None and word["x0"] - last_x > 30 and buffer:
                value = parse_amount(" ".join(buffer))
                if value is not None:
                    amounts.append(value)
                buffer = []
            buffer.append(word["text"])
            last_x = word["x1"]
        if buffer:
            value = parse_amount(" ".join(buffer))
            if value is not None:
                amounts.append(value)

        description_text = " ".join(w["text"] for w in described).strip()
        quantity: Decimal = Decimal(1)
        unit = ""
        match = re.match(r"^(\d+(?:[.,]\d+)?)\s+(\S+)?\s*(.*)$", description_text)
        if match and match.group(3):
            parsed_qty = parse_amount(match.group(1))
            maybe_unit = (match.group(2) or "").strip()
            if parsed_qty is not None and re.match(r"^[A-Za-zá-žÁ-Ž.]{1,6}$", maybe_unit or ""):
                quantity, unit, description_text = parsed_qty, maybe_unit, match.group(3).strip()

        if not description_text:
            continue

        if len(amounts) >= 2:
            unit_price, line_total = amounts[0], amounts[-1]
        elif len(amounts) == 1:
            unit_price = line_total = amounts[0]
            if quantity and quantity != 0:
                unit_price = (line_total / quantity)
        else:
            continue

        items.append({
            "name": description_text,
            "quantity": quantity,
            "unit": unit,
            "unit_price": unit_price,
            "total": line_total,
            "vat_rate": Decimal(0),
        })

    if not items:
        result.warnings.append("No line items parsed.")
    return items


def _score(data: dict, warnings: List[str]) -> float:
    checks = [
        bool(data.get("number")),
        bool(data.get("issue_date")),
        bool(data.get("due_date")),
        bool((data.get("client") or {}).get("name")),
        data.get("total") is not None,
        bool(data.get("items")),
        bool(data.get("currency")),
    ]
    score = sum(checks) / len(checks)

    total = data.get("total")
    items = data.get("items") or []
    if total is not None and items:
        summed = sum((i["total"] for i in items), Decimal(0))
        if abs(summed - total) <= Decimal("0.05"):
            score = min(1.0, score + 0.1)
        else:
            score = max(0.0, score - 0.25)
            warnings.append(
                f"Line items sum to {summed} but the invoice total is {total}."
            )
    return round(min(score, 1.0), 3)
