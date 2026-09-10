"""First-run setup.

Creates an empty company profile so the app has something to render against.
No identity, no bank accounts, no clients — everything is filled in by the
user under Settings. Only ever runs against an empty database.
"""
from sqlmodel import Session, select

from ..models import BankAccount, CompanyProfile

# Neutral starting point. Nothing here identifies anyone; the values are just
# the most common defaults for a Czech freelancer, all editable in Settings.
DEFAULT_PROFILE = dict(
    name="",
    street="",
    city="",
    zip="",
    country_code="CZ",
    ico="",
    vat_mode="none",
    default_currency="CZK",
    default_due_days=14,
    default_language="cs",
    number_pattern="{YYYY}-{NN}",
    variable_symbol_pattern="{YYYY}{NN}",
)


def ensure_seed_rows(session: Session) -> None:
    """Create the single profile row if the database is brand new."""
    if session.get(CompanyProfile, 1) is None:
        session.add(CompanyProfile(id=1, **DEFAULT_PROFILE))
        session.commit()


def needs_setup(session: Session) -> bool:
    """True when the user has not yet filled in who they are."""
    profile = session.get(CompanyProfile, 1)
    if profile is None or not profile.name.strip():
        return True
    return session.exec(select(BankAccount).limit(1)).first() is None
