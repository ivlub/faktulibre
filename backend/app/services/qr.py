"""Payment QR codes.

CZK -> SPAYD (Czech 'QR Platba', read by every Czech banking app).
EUR -> EPC069-12 (SEPA Credit Transfer, read across the euro area).
Other currencies have no interoperable standard, so no code is drawn.
"""
import re
import unicodedata
from decimal import Decimal
from typing import Optional

import segno


def _ascii(text: str, limit: int) -> str:
    normalized = unicodedata.normalize("NFKD", text or "")
    stripped = "".join(c for c in normalized if not unicodedata.combining(c))
    cleaned = "".join(c for c in stripped if 32 <= ord(c) < 127)
    return cleaned.strip()[:limit]


def _amount(value) -> str:
    return f"{Decimal(str(value or 0)):.2f}"


def spayd_payload(iban: str, amount, currency: str, variable_symbol: str = "",
                  message: str = "", due: Optional[str] = None, bic: str = "") -> str:
    account = iban.replace(" ", "").upper()
    if bic:
        account = f"{account}+{bic.replace(' ', '').upper()}"
    fields = [f"ACC:{account}", f"AM:{_amount(amount)}", f"CC:{currency.upper()}"]
    if variable_symbol:
        fields.append(f"X-VS:{_ascii(variable_symbol, 10)}")
    if due:
        fields.append(f"DT:{due}")
    if message:
        fields.append(f"MSG:{_ascii(message, 60)}")
    return "SPD*1.0*" + "*".join(fields)


def epc_payload(iban: str, beneficiary: str, amount, bic: str = "", remittance: str = "") -> str:
    lines = [
        "BCD",                                  # service tag
        "002",                                  # version
        "1",                                    # UTF-8
        "SCT",                                  # SEPA credit transfer
        bic.replace(" ", "").upper(),
        (beneficiary or "")[:70],
        iban.replace(" ", "").upper(),
        f"EUR{_amount(amount)}",
        "",                                     # purpose
        "",                                     # structured reference
        (remittance or "")[:140],               # unstructured remittance
        "",
    ]
    return "\n".join(lines)


def payment_qr_svg(*, iban: str, amount, currency: str, beneficiary: str = "",
                   variable_symbol: str = "", message: str = "", due: Optional[str] = None,
                   bic: str = "", scale: int = 4) -> Optional[dict]:
    """Return {'svg': ..., 'kind': 'spayd'|'epc'} or None when no standard applies."""
    if not iban or not amount or Decimal(str(amount)) <= 0:
        return None

    currency = (currency or "").upper()
    if currency == "CZK":
        payload, kind = spayd_payload(iban, amount, currency, variable_symbol, message, due, bic), "spayd"
    elif currency == "EUR":
        payload, kind = epc_payload(iban, beneficiary, amount, bic, message or variable_symbol), "epc"
    else:
        return None

    qr = segno.make(payload, error="m")
    svg = qr.svg_inline(scale=scale, border=0, dark="#111111")
    return {"svg": svg, "kind": kind, "payload": payload}


def czech_iban(account: str) -> str:
    """Derive the IBAN from a Czech account number ('123456-1234567890/0800').

    Czech PDFs usually print only the domestic form, but the QR payment
    standards need an IBAN, so compute it rather than dropping the code.
    """
    account = (account or "").replace(" ", "")
    match = re.fullmatch(r"(?:(\d{1,6})-)?(\d{1,10})/(\d{4})", account)
    if not match:
        return ""
    prefix, number, bank = match.groups()
    bban = f"{bank}{(prefix or '0').zfill(6)}{number.zfill(10)}"

    # ISO 13616 check digits: move 'CZ00' to the end, letters -> numbers, mod 97.
    rearranged = bban + "1235" + "00"          # C=12, Z=35
    check = 98 - (int(rearranged) % 97)
    return f"CZ{check:02d}{bban}"
