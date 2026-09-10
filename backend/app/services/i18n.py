"""Invoice document strings. Keys are stable; only the rendered text is localised."""

STRINGS = {
    "cs": {
        "invoice": "Faktura",
        "invoice_tax": "Faktura – daňový doklad",
        "supplier": "Dodavatel",
        "customer": "Odběratel",
        "ico": "IČO",
        "dic": "DIČ",
        "vat_id": "DIČ",
        "issue_date": "Datum vystavení",
        "due_date": "Datum splatnosti",
        "taxable_date": "Datum zdanitelného plnění",
        "variable_symbol": "Variabilní symbol",
        "order_number": "Číslo objednávky",
        "payment_method": "Způsob platby",
        "bank_account": "Bankovní účet",
        "payment_details": "Platební údaje",
        "iban": "IBAN",
        "bic": "SWIFT/BIC",
        "description": "Popis",
        "quantity": "Počet",
        "unit": "MJ",
        "unit_price": "Cena za MJ",
        "vat_rate": "DPH",
        "line_total": "Celkem",
        "subtotal": "Mezisoučet",
        "vat": "DPH",
        "total_due": "Celkem k úhradě",
        "qr_payment": "QR platba",
        "qr_hint": "Naskenujte v bankovní aplikaci",
        "page": "Strana",
        "of": "z",
        "bank_transfer": "Převodem",
        "cash": "Hotově",
        "card": "Kartou",
        "other": "Jiný",
        "note": "Poznámka",
        "reverse_charge": "Daň odvede zákazník – přenesení daňové povinnosti podle čl. 196 směrnice 2006/112/ES.",
        "non_vat": "Neplátce DPH.",
        "exchange_note": "Přepočteno kurzem {rate} CZK / 1 {currency}. Celkem {total} CZK.",
        "issued_by": "Vystavil",
    },
    "en": {
        "invoice": "Invoice",
        "invoice_tax": "Invoice – tax document",
        "supplier": "Supplier",
        "customer": "Customer",
        "ico": "Reg. no.",
        "dic": "VAT no.",
        "vat_id": "VAT no.",
        "issue_date": "Issued on",
        "due_date": "Due on",
        "taxable_date": "Date of taxable supply",
        "variable_symbol": "Reference",
        "order_number": "Order number",
        "payment_method": "Payment method",
        "bank_account": "Bank account",
        "payment_details": "Payment details",
        "iban": "IBAN",
        "bic": "SWIFT/BIC",
        "description": "Description",
        "quantity": "Qty",
        "unit": "Unit",
        "unit_price": "Unit price",
        "vat_rate": "VAT",
        "line_total": "Total",
        "subtotal": "Subtotal",
        "vat": "VAT",
        "total_due": "Total due",
        "qr_payment": "QR payment",
        "qr_hint": "Scan in your banking app",
        "page": "Page",
        "of": "of",
        "bank_transfer": "Bank transfer",
        "cash": "Cash",
        "card": "Card",
        "other": "Other",
        "note": "Note",
        "reverse_charge": "Reverse charge – VAT to be accounted for by the recipient under Art. 196 of Directive 2006/112/EC.",
        "non_vat": "Not registered for VAT.",
        "exchange_note": "Converted at {rate} CZK / 1 {currency}. Total {total} CZK.",
        "issued_by": "Issued by",
    },
}

STRINGS["sk"] = {
    **STRINGS["cs"],
    "invoice": "Faktúra",
    "invoice_tax": "Faktúra – daňový doklad",
    "supplier": "Dodávateľ",
    "customer": "Odberateľ",
    "ico": "IČO",
    "issue_date": "Dátum vystavenia",
    "due_date": "Dátum splatnosti",
    "payment_method": "Spôsob platby",
    "bank_account": "Bankový účet",
    "payment_details": "Platobné údaje",
    "description": "Popis",
    "quantity": "Počet",
    "total_due": "Celkom na úhradu",
    "bank_transfer": "Prevodom",
}

STRINGS["de"] = {
    **STRINGS["en"],
    "invoice": "Rechnung",
    "supplier": "Lieferant",
    "customer": "Kunde",
    "ico": "Reg.-Nr.",
    "dic": "USt-IdNr.",
    "vat_id": "USt-IdNr.",
    "issue_date": "Rechnungsdatum",
    "due_date": "Fällig am",
    "variable_symbol": "Referenz",
    "payment_method": "Zahlungsart",
    "bank_account": "Bankkonto",
    "payment_details": "Zahlungsdaten",
    "description": "Beschreibung",
    "quantity": "Menge",
    "unit": "Einheit",
    "unit_price": "Einzelpreis",
    "line_total": "Gesamt",
    "subtotal": "Zwischensumme",
    "total_due": "Zu zahlen",
    "bank_transfer": "Überweisung",
    "reverse_charge": "Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge) gemäß Art. 196 der Richtlinie 2006/112/EG.",
    "non_vat": "Nicht umsatzsteuerpflichtig.",
}


def t(language: str) -> dict:
    return STRINGS.get((language or "cs").lower(), STRINGS["cs"])


LANGUAGES = [
    {"code": "cs", "label": "Čeština"},
    {"code": "en", "label": "English"},
    {"code": "sk", "label": "Slovenčina"},
    {"code": "de", "label": "Deutsch"},
]


# Country names for the address blocks, printed only on cross-border invoices.
COUNTRY_NAMES = {
    "cs": {
        "CZ": "Česká republika", "SK": "Slovensko", "DE": "Německo", "AT": "Rakousko",
        "PL": "Polsko", "NL": "Nizozemsko", "BE": "Belgie", "FR": "Francie",
        "IT": "Itálie", "ES": "Španělsko", "PT": "Portugalsko", "IE": "Irsko",
        "SE": "Švédsko", "DK": "Dánsko", "FI": "Finsko", "NO": "Norsko",
        "HU": "Maďarsko", "RO": "Rumunsko", "BG": "Bulharsko", "HR": "Chorvatsko",
        "SI": "Slovinsko", "EE": "Estonsko", "LV": "Lotyšsko", "LT": "Litva",
        "LU": "Lucembursko", "GR": "Řecko", "CY": "Kypr", "MT": "Malta",
        "CH": "Švýcarsko", "GB": "Velká Británie", "US": "Spojené státy americké",
        "CA": "Kanada", "AU": "Austrálie", "UA": "Ukrajina",
    },
    "en": {
        "CZ": "Czech Republic", "SK": "Slovakia", "DE": "Germany", "AT": "Austria",
        "PL": "Poland", "NL": "Netherlands", "BE": "Belgium", "FR": "France",
        "IT": "Italy", "ES": "Spain", "PT": "Portugal", "IE": "Ireland",
        "SE": "Sweden", "DK": "Denmark", "FI": "Finland", "NO": "Norway",
        "HU": "Hungary", "RO": "Romania", "BG": "Bulgaria", "HR": "Croatia",
        "SI": "Slovenia", "EE": "Estonia", "LV": "Latvia", "LT": "Lithuania",
        "LU": "Luxembourg", "GR": "Greece", "CY": "Cyprus", "MT": "Malta",
        "CH": "Switzerland", "GB": "United Kingdom", "US": "United States of America",
        "CA": "Canada", "AU": "Australia", "UA": "Ukraine",
    },
}
COUNTRY_NAMES["sk"] = COUNTRY_NAMES["cs"]
COUNTRY_NAMES["de"] = COUNTRY_NAMES["en"]


def country_name(code: str, language: str = "cs") -> str:
    code = (code or "").upper()
    table = COUNTRY_NAMES.get((language or "cs").lower(), COUNTRY_NAMES["en"])
    return table.get(code, code)
