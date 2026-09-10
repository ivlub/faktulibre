from decimal import Decimal, ROUND_HALF_UP
from typing import Iterator

from sqlalchemy import Integer
from sqlalchemy.types import TypeDecorator
from sqlmodel import Session, SQLModel, create_engine

from .config import DB_PATH


class Money(TypeDecorator):
    """Exact decimal storage for SQLite.

    Values are persisted as integers scaled by 10^4, so nothing is ever routed
    through a float and SUM()/ORDER BY still work at the SQL level.
    """

    impl = Integer
    cache_ok = True
    SCALE = 10**4

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        dec = Decimal(str(value)) * self.SCALE
        return int(dec.quantize(Decimal(1), rounding=ROUND_HALF_UP))

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        return Decimal(value) / Decimal(self.SCALE)


engine = create_engine(
    f"sqlite:///{DB_PATH}",
    echo=False,
    connect_args={"check_same_thread": False},
)


def init_db() -> None:
    from . import models  # noqa: F401  (registers tables)

    SQLModel.metadata.create_all(engine)
    from .services.bootstrap import ensure_seed_rows

    with Session(engine) as session:
        ensure_seed_rows(session)


def get_session() -> Iterator[Session]:
    with Session(engine) as session:
        yield session
