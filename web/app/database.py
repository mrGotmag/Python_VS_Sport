from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import Session

from app.config import settings
from app.models import Base, GlobalSettings

connect_args = {"check_same_thread": False} if "sqlite" in settings.database_url else {}
engine = create_engine(settings.database_url, connect_args=connect_args)


@event.listens_for(engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA synchronous=NORMAL")
    cursor.close()


def ensure_team_columns():
    """Add newly introduced team columns for existing installations."""
    inspector = inspect(engine)
    if "teams" not in inspector.get_table_names():
        return

    columns = {column["name"] for column in inspector.get_columns("teams")}
    with engine.connect() as connection:
        migrations = {
            "scheduled_start_at": "DATETIME",
            "max_size": "INTEGER",
            "end_phase_index": "INTEGER",
        }
        for name, sql_type in migrations.items():
            if name not in columns:
                try:
                    connection.execute(text(f"ALTER TABLE teams ADD COLUMN {name} {sql_type}"))
                    print(f"[MIGRATE] teams.{name} added")
                except Exception as error:
                    print(f"[MIGRATE] {name}: {error}")
        connection.commit()


def initialize_database():
    Base.metadata.create_all(bind=engine)
    ensure_team_columns()


def initialize_global_settings():
    with Session(engine) as db:
        if not db.query(GlobalSettings).first():
            db.add(GlobalSettings(id=1, is_started=False, is_paused=False))
            db.commit()
