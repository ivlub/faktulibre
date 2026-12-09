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
    _add_missing_columns()
    from .services.bootstrap import ensure_seed_rows

    with Session(engine) as session:
        ensure_seed_rows(session)


def _add_missing_columns() -> None:
    """create_all() never alters existing tables, so add columns introduced
    after a database was first created (text and boolean columns, using the model default)."""
    from sqlalchemy import Boolean, String, inspect, text
    from sqlmodel import AutoString

    inspector = inspect(engine)
    with engine.begin() as conn:
        for table in SQLModel.metadata.sorted_tables:
            existing = {c["name"] for c in inspector.get_columns(table.name)}
            for column in table.columns:
                if column.name in existing:
                    continue
                if isinstance(column.type, (String, AutoString)):
                    ddl = "VARCHAR NOT NULL DEFAULT ''"
                elif isinstance(column.type, Boolean):
                    default = column.default.arg if column.default is not None else False
                    ddl = f"BOOLEAN NOT NULL DEFAULT {int(bool(default))}"
                else:
                    continue
                conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {ddl}'))


def get_session() -> Iterator[Session]:
    with Session(engine) as session:
        yield session
