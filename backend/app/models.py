from datetime import date, datetime
from decimal import Decimal
from typing import List, Optional

from sqlalchemy import Column, Text, UniqueConstraint
from sqlmodel import Field, Relationship, SQLModel

from .db import Money


def _now() -> datetime:
    return datetime.utcnow()


class CompanyProfile(SQLModel, table=True):
    """Single-row table (id=1) holding the issuer's own details."""

    __tablename__ = "company_profile"

    id: Optional[int] = Field(default=1, primary_key=True)
    name: str = ""
    street: str = ""
    city: str = ""
    zip: str = ""
    country_code: str = "CZ"

    ico: str = ""
    dic: str = ""
    # none = neplátce, identified = identifikovaná osoba, payer = plátce DPH
    vat_mode: str = "none"

    email: str = ""
    phone: str = ""
    web: str = ""

    logo_filename: str = ""
    signature_filename: str = ""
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
    # {YYYY} year, {NN}/{NNN}/{NNNN} zero-padded sequence, {MM} month
    number_pattern: str = "{YYYY}-{NN}"
    variable_symbol_pattern: str = "{YYYY}{NN}"

    updated_at: datetime = Field(default_factory=_now)


class BankAccount(SQLModel, table=True):
    __tablename__ = "bank_account"

    id: Optional[int] = Field(default=None, primary_key=True)
    label: str = ""
    currency: str = "CZK"
    account_number: str = ""     # domestic form: Czech 123456-1234567890/0800, UK 8 digits
    bank_code: str = ""
    sort_code: str = ""          # UK only, e.g. 12-34-56
    account_holder: str = ""     # name for UK Confirmation of Payee
    bank_name: str = ""
    iban: str = ""
    bic: str = ""
    is_default: bool = False
    archived: bool = False
    sort_order: int = 0
    created_at: datetime = Field(default_factory=_now)


class Contact(SQLModel, table=True):
    __tablename__ = "contact"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True)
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
    note: str = Field(default="", sa_column=Column(Text))

    default_currency: str = ""
    default_due_days: Optional[int] = None
    default_language: str = ""
    default_unit_price: Optional[Decimal] = Field(default=None, sa_column=Column(Money))
    default_item_name: str = ""

    archived: bool = False
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)

    invoices: List["Invoice"] = Relationship(back_populates="contact")


class Invoice(SQLModel, table=True):
    __tablename__ = "invoice"
    __table_args__ = (UniqueConstraint("number", name="uq_invoice_number"),)

    id: Optional[int] = Field(default=None, primary_key=True)
    number: str = Field(index=True)
    variable_symbol: str = ""
    order_number: str = ""

    contact_id: Optional[int] = Field(default=None, foreign_key="contact.id", index=True)
    # Frozen copy of the client's details as they were when issued.
    client_name: str = ""
    client_street: str = ""
    client_street2: str = ""
    client_city: str = ""
    client_zip: str = ""
    client_country_code: str = ""
    client_ico: str = ""
    client_dic: str = ""
    client_vat_id: str = ""

    issue_date: date = Field(index=True)
    due_date: date
    taxable_date: Optional[date] = None

    currency: str = "CZK"
    exchange_rate: Decimal = Field(default=Decimal(1), sa_column=Column(Money))
    language: str = "cs"

    bank_account_id: Optional[int] = Field(default=None, foreign_key="bank_account.id")
    bank_account_number: str = ""
    bank_sort_code: str = ""
    bank_account_holder: str = ""
    bank_iban: str = ""
    bank_bic: str = ""
    bank_name: str = ""

    payment_method: str = "bank"      # bank | cash | card | other
    reverse_charge: bool = False
    show_czk_total: bool = True       # print the "≈ X CZK at ČNB rate" note on foreign-currency PDFs
    vat_mode: str = "none"

    subtotal: Decimal = Field(default=Decimal(0), sa_column=Column(Money))
    vat_total: Decimal = Field(default=Decimal(0), sa_column=Column(Money))
    total: Decimal = Field(default=Decimal(0), sa_column=Column(Money))
    total_czk: Decimal = Field(default=Decimal(0), sa_column=Column(Money))

    status: str = Field(default="issued", index=True)  # draft | issued | paid | cancelled
    paid_on: Optional[date] = None
    paid_amount: Optional[Decimal] = Field(default=None, sa_column=Column(Money))

    note: str = Field(default="", sa_column=Column(Text))
    footer_note: str = Field(default="", sa_column=Column(Text))

    source: str = "manual"            # manual | imported
    import_filename: str = ""
    import_confidence: Optional[float] = None
    import_warnings: str = Field(default="", sa_column=Column(Text))

    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)

    contact: Optional[Contact] = Relationship(back_populates="invoices")
    items: List["InvoiceItem"] = Relationship(
        back_populates="invoice",
        sa_relationship_kwargs={"cascade": "all, delete-orphan", "order_by": "InvoiceItem.position"},
    )


class InvoiceItem(SQLModel, table=True):
    __tablename__ = "invoice_item"

    id: Optional[int] = Field(default=None, primary_key=True)
    invoice_id: Optional[int] = Field(default=None, foreign_key="invoice.id", index=True)
    position: int = 0
    name: str = ""
    quantity: Decimal = Field(default=Decimal(1), sa_column=Column(Money))
    unit: str = ""
    unit_price: Decimal = Field(default=Decimal(0), sa_column=Column(Money))
    vat_rate: Decimal = Field(default=Decimal(0), sa_column=Column(Money))
    total: Decimal = Field(default=Decimal(0), sa_column=Column(Money))

    invoice: Optional[Invoice] = Relationship(back_populates="items")


class ExchangeRate(SQLModel, table=True):
    """Cached ČNB daily rates so PDFs and reports stay reproducible offline."""

    __tablename__ = "exchange_rate"
    __table_args__ = (UniqueConstraint("day", "currency", name="uq_rate_day_currency"),)

    id: Optional[int] = Field(default=None, primary_key=True)
    day: date = Field(index=True)
    currency: str = Field(index=True)
    rate: Decimal = Field(sa_column=Column(Money))   # CZK per `amount` units
    amount: int = 1
    fetched_at: datetime = Field(default_factory=_now)
