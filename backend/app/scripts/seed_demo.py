"""Populate the database with fictional data so the app can be explored.

    python -m app.scripts.seed_demo            # add demo data
    python -m app.scripts.seed_demo --reset    # remove it again

Every name, company number and bank account below is invented. Never point this
at a database holding real invoices — use --reset to undo, but take a backup
first if you are unsure.
"""
import argparse
import random
from datetime import date, timedelta
from decimal import Decimal

from sqlmodel import Session, select

from ..db import engine, init_db
from ..models import BankAccount, CompanyProfile, Contact, Invoice, InvoiceItem
from ..services.numbering import render_pattern
from ..services.totals import line_total, q

DEMO_TAG = "[demo]"

PROFILE = dict(
    name="Demo Freelancer",
    street="Ukázková 1",
    city="Praha",
    zip="110 00",
    country_code="CZ",
    ico="00000000",
    vat_mode="none",
    email="demo@example.com",
    register_note_cs="Fyzická osoba zapsaná v živnostenském rejstříku.",
    register_note_en="Natural person registered in the Czech Trade Register.",
)

ACCOUNTS = [
    dict(label="Demo bank – CZK", currency="CZK", account_number="123456-1234567890/0800",
         bank_code="0800", bank_name="Demo Bank", iban="CZ0508001234561234567890",
         bic="DEMOCZPPXXX", is_default=True, sort_order=0),
    dict(label="Demo bank – EUR", currency="EUR", account_number="123457-1234567890/0800",
         bank_code="0800", bank_name="Demo Bank", iban="CZ2408001234571234567890",
         bic="DEMOCZPPXXX", is_default=False, sort_order=1),
]

CLIENTS = [
    dict(name="Severin Digital s.r.o.", street="Dlouhá 12", city="Praha", zip="110 00",
         country_code="CZ", ico="11111111", dic="CZ11111111", vat_id="CZ11111111",
         default_currency="CZK", default_item_name="Vývoj software na míru"),
    dict(name="Nordvik Systems AB", street="Storgatan 4", city="Stockholm", zip="111 51",
         country_code="SE", ico="22222222", vat_id="SE222222222201",
         default_currency="EUR", default_item_name="Software Development Services"),
    dict(name="Halberd Analytics B.V.", street="Herengracht 100", city="Amsterdam",
         zip="1015 BS", country_code="NL", ico="33333333", vat_id="NL333333333B01",
         default_currency="EUR", default_item_name="Data Engineering Services"),
    dict(name="Pinewood Labs Inc.", street="500 Market Street", city="Austin TX",
         zip="78701", country_code="US", ico="", default_currency="USD",
         default_item_name="Full Stack Development Services"),
    dict(name="Kovárna Novotný s.r.o.", street="Nádražní 8", city="Brno", zip="602 00",
         country_code="CZ", ico="44444444", dic="CZ44444444", vat_id="CZ44444444",
         default_currency="CZK", default_item_name="Konzultace a technická podpora"),
]

RATES = {"CZK": Decimal(1), "EUR": Decimal("24.50"), "USD": Decimal("21.50")}


def reset(session: Session) -> int:
    """Remove everything the seeder created, identified by the demo tag."""
    invoices = session.exec(select(Invoice).where(Invoice.note.contains(DEMO_TAG))).all()
    for invoice in invoices:
        for item in session.exec(
            select(InvoiceItem).where(InvoiceItem.invoice_id == invoice.id)
        ).all():
            session.delete(item)
        session.delete(invoice)

    for contact in session.exec(select(Contact)).all():
        if contact.note and DEMO_TAG in contact.note:
            session.delete(contact)
    for account in session.exec(select(BankAccount)).all():
        if account.bank_name == "Demo Bank":
            session.delete(account)
    session.commit()
    return len(invoices)


def seed(session: Session, years: int = 3) -> int:
    profile = session.get(CompanyProfile, 1)
    if profile is None:
        profile = CompanyProfile(id=1)
        session.add(profile)
    for key, value in PROFILE.items():
        setattr(profile, key, value)

    if not session.exec(select(BankAccount).where(BankAccount.bank_name == "Demo Bank")).first():
        for row in ACCOUNTS:
            session.add(BankAccount(**row))
    session.commit()

    accounts = {a.currency: a for a in
                session.exec(select(BankAccount).where(BankAccount.bank_name == "Demo Bank")).all()}

    contacts = []
    for row in CLIENTS:
        existing = session.exec(select(Contact).where(Contact.name == row["name"])).first()
        if existing is None:
            existing = Contact(**row, note=DEMO_TAG)
            session.add(existing)
            session.flush()
        contacts.append(existing)
    session.commit()

    rng = random.Random(20260910)          # deterministic, so reruns look the same
    today = date.today()
    created = 0

    for offset in range(years - 1, -1, -1):
        year = today.year - offset
        count = rng.randint(8, 14)
        sequence = 0
        for _ in range(count):
            sequence += 1
            contact = rng.choice(contacts)
            currency = contact.default_currency or "CZK"
            issue = date(year, rng.randint(1, 12), rng.randint(1, 28))
            if issue > today:
                continue

            quantity = Decimal(rng.randint(6, 130))
            unit_price = (Decimal(rng.choice([900, 1100, 1400]))
                          if currency == "CZK" else Decimal(rng.choice([40, 45, 55, 65])))
            total = line_total(quantity, unit_price, currency)
            account = accounts.get(currency) or accounts.get("EUR") or accounts.get("CZK")
            rate = RATES.get(currency, Decimal(1))
            country = (contact.country_code or "CZ").upper()

            invoice = Invoice(
                number=render_pattern("{YYYY}-{NN}", issue, sequence),
                variable_symbol=f"{year}{sequence:02d}",
                contact_id=contact.id,
                client_name=contact.name, client_street=contact.street,
                client_city=contact.city, client_zip=contact.zip,
                client_country_code=country, client_ico=contact.ico,
                client_dic=contact.dic, client_vat_id=contact.vat_id,
                issue_date=issue, due_date=issue + timedelta(days=14),
                currency=currency, exchange_rate=rate,
                language="cs" if country == "CZ" else "en",
                bank_account_id=account.id if account else None,
                bank_account_number=account.account_number if account else "",
                bank_iban=account.iban if account else "",
                bank_bic=account.bic if account else "",
                payment_method="bank",
                reverse_charge=country not in ("CZ", "US") and bool(contact.vat_id),
                vat_mode="none",
                subtotal=total, vat_total=Decimal(0), total=total,
                total_czk=q(total * rate, "CZK"),
                status="paid" if issue < today - timedelta(days=20) else "issued",
                paid_on=(issue + timedelta(days=rng.randint(3, 25))
                         if issue < today - timedelta(days=20) else None),
                note=DEMO_TAG,
                source="manual",
            )
            if session.exec(select(Invoice).where(Invoice.number == invoice.number)).first():
                continue
            session.add(invoice)
            session.flush()
            session.add(InvoiceItem(
                invoice_id=invoice.id, position=0,
                name=contact.default_item_name or "Consulting",
                quantity=quantity, unit="h" if currency == "CZK" else "hours",
                unit_price=unit_price, vat_rate=Decimal(0), total=total,
            ))
            created += 1

    session.commit()
    return created


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed or clear FaktuLibre demo data.")
    parser.add_argument("--reset", action="store_true", help="remove demo data instead")
    parser.add_argument("--years", type=int, default=3, help="how many years to generate")
    args = parser.parse_args()

    init_db()
    with Session(engine) as session:
        if args.reset:
            removed = reset(session)
            print(f"Removed {removed} demo invoice(s).")
        else:
            created = seed(session, years=args.years)
            print(f"Created {created} demo invoice(s) across {args.years} year(s).")
            print("Open the app and take a look. Undo with: --reset")


if __name__ == "__main__":
    main()
