"""Request/response shapes for the API. Persistence models live in models.py."""
from datetime import date
from decimal import Decimal
from typing import List, Optional

from pydantic import BaseModel, Field


class ItemIn(BaseModel):
    name: str = ""
    quantity: Decimal = Decimal(1)
    unit: str = ""
    unit_price: Decimal = Decimal(0)
    vat_rate: Decimal = Decimal(0)


class InvoiceIn(BaseModel):
    number: Optional[str] = None
    variable_symbol: Optional[str] = None
    order_number: str = ""
    contact_id: Optional[int] = None

    issue_date: date
    due_date: Optional[date] = None
    taxable_date: Optional[date] = None

    currency: str = "CZK"
    exchange_rate: Optional[Decimal] = None
    language: str = "cs"

    bank_account_id: Optional[int] = None
    payment_method: str = "bank"
    reverse_charge: bool = False
    show_czk_total: bool = True

    status: str = "issued"
    paid_on: Optional[date] = None

    note: str = ""
    items: List[ItemIn] = Field(default_factory=list)

    # Overrides for a one-off client that should not enter the contact book.
    client_name: Optional[str] = None
    client_street: Optional[str] = None
    client_street2: Optional[str] = None
    client_city: Optional[str] = None
    client_zip: Optional[str] = None
    client_country_code: Optional[str] = None
    client_ico: Optional[str] = None
    client_dic: Optional[str] = None
    client_vat_id: Optional[str] = None


class ContactIn(BaseModel):
    name: str
    street: str = ""
    street2: str = ""
    city: str = ""
    zip: str = ""
    country_code: str = "CZ"
    ico: str = ""
    dic: str = ""
    vat_id: str = ""
    email: str = ""
    phone: str = ""
    web: str = ""
    note: str = ""
    default_currency: str = ""
    default_due_days: Optional[int] = None
    default_language: str = ""
    default_unit_price: Optional[Decimal] = None
    default_item_name: str = ""
    archived: bool = False


class BankAccountIn(BaseModel):
    label: str = ""
    currency: str = "CZK"
    account_number: str = ""
    bank_code: str = ""
    sort_code: str = ""
    account_holder: str = ""
    bank_name: str = ""
    iban: str = ""
    bic: str = ""
    is_default: bool = False
    archived: bool = False
    sort_order: int = 0


class ProfileIn(BaseModel):
    name: str = ""
    street: str = ""
    city: str = ""
    zip: str = ""
    country_code: str = "CZ"
    ico: str = ""
    dic: str = ""
    vat_mode: str = "none"
    email: str = ""
    phone: str = ""
    web: str = ""
    accent_color: str = "#2a78d6"
    register_note_cs: str = ""
    register_note_en: str = ""
    non_vat_note_cs: str = ""
    non_vat_note_en: str = ""
    footer_note_cs: str = ""
    footer_note_en: str = ""
    default_currency: str = "CZK"
    default_due_days: int = 14
    default_language: str = "cs"
    default_unit: str = "ks"
    number_pattern: str = "{YYYY}-{NN}"
    variable_symbol_pattern: str = "{YYYY}{NN}"


class StatusIn(BaseModel):
    status: str
    paid_on: Optional[date] = None
    paid_amount: Optional[Decimal] = None


class ImportCommitIn(BaseModel):
    candidates: List[dict]
    overwrite: bool = False
