from __future__ import annotations

from collections.abc import Iterator

from sqlalchemy import event
from sqlmodel import Session, SQLModel, create_engine

from .config import settings

engine = create_engine(
    f"sqlite:///{settings.db_path.as_posix()}",
    connect_args={"check_same_thread": False, "timeout": 30},
)


@event.listens_for(engine, "connect")
def _sqlite_pragmas(dbapi_conn, _record) -> None:  # type: ignore[no-untyped-def]
    cur = dbapi_conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL")
    cur.execute("PRAGMA foreign_keys=ON")
    cur.close()


def init_db() -> None:
    from . import models  # noqa: F401  (register tables)

    _add_missing_columns()  # first: the rebuild below copies every current column
    _upgrade_autoincrement(("run", "invoice"))
    SQLModel.metadata.create_all(engine)


def _add_missing_columns() -> None:
    """Databases created before a nullable column was added to a model: add it in place (rows keep NULL)."""
    with engine.begin() as conn:
        for name, table in SQLModel.metadata.tables.items():
            have = {r[1] for r in conn.exec_driver_sql(f'PRAGMA table_info("{name}")').all()}
            if not have:
                continue  # table doesn't exist yet; create_all makes it whole
            for col in table.columns:
                if col.name not in have and col.nullable and not col.primary_key:
                    ddl = col.type.compile(dialect=engine.dialect)
                    conn.exec_driver_sql(f'ALTER TABLE "{name}" ADD COLUMN "{col.name}" {ddl}')
                    for idx in table.indexes:
                        if [c.name for c in idx.columns] == [col.name]:
                            idx.create(conn, checkfirst=True)


def _upgrade_autoincrement(tables: tuple[str, ...]) -> None:
    """Databases created before ids became AUTOINCREMENT: rebuild those tables once, keeping every row."""
    with engine.begin() as conn:
        for name in tables:
            row = conn.exec_driver_sql("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (name,)).first()
            if row is None or "AUTOINCREMENT" in (row[0] or "").upper():
                continue
            conn.exec_driver_sql(f'ALTER TABLE "{name}" RENAME TO "{name}__old"')
            for idx in conn.exec_driver_sql(
                    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL",
                    (f"{name}__old",)).all():
                conn.exec_driver_sql(f'DROP INDEX "{idx[0]}"')
            table = SQLModel.metadata.tables[name]
            table.create(conn)
            cols = ", ".join(f'"{c.name}"' for c in table.columns)
            conn.exec_driver_sql(f'INSERT INTO "{name}" ({cols}) SELECT {cols} FROM "{name}__old"')
            conn.exec_driver_sql(f'DROP TABLE "{name}__old"')


def get_session() -> Iterator[Session]:
    with Session(engine) as session:
        yield session
