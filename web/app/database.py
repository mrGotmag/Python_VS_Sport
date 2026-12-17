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
    if "sport_results" in inspect(engine).get_table_names():
        with engine.begin() as connection:
            sport_result_columns = {
                column["name"]: str(column["type"])
                for column in inspect(engine).get_columns("sport_results")
            }
            if sport_result_columns.get("attempts", "").upper() not in ("REAL", "FLOAT", "DOUBLE", "DOUBLE PRECISION"):
                connection.execute(text(
                    "ALTER TABLE sport_results RENAME TO sport_results_legacy"
                ))
                connection.execute(text(
                    """
                    CREATE TABLE sport_results (
                        id INTEGER PRIMARY KEY,
                        team_id INTEGER NOT NULL,
                        participant_id INTEGER,
                        phase_id INTEGER,
                        exercise_name VARCHAR(128) NOT NULL,
                        attempts FLOAT NOT NULL DEFAULT 0.0,
                        created_at DATETIME
                    )
                    """
                ))
                connection.execute(text(
                    """
                    INSERT INTO sport_results
                        (id, team_id, participant_id, phase_id, exercise_name, attempts, created_at)
                    SELECT id, team_id, participant_id, phase_id, exercise_name,
                           CAST(attempts AS REAL), created_at
                    FROM sport_results_legacy
                    """
                ))
                connection.execute(text("DROP TABLE sport_results_legacy"))
            duplicate_rows = connection.execute(text(
                """
                SELECT participant_id, phase_id, COUNT(*) AS cnt
                FROM sport_results
                WHERE participant_id IS NOT NULL AND phase_id IS NOT NULL
                GROUP BY participant_id, phase_id
                HAVING COUNT(*) > 1
                """
            )).fetchall()
            for participant_id, phase_id, _ in duplicate_rows:
                ids = connection.execute(text(
                    """
                    SELECT id FROM sport_results
                    WHERE participant_id = :participant_id AND phase_id = :phase_id
                    ORDER BY id DESC
                    """
                ), {"participant_id": participant_id, "phase_id": phase_id}).fetchall()
                if len(ids) > 1:
                    keep_id = ids[0][0]
                    connection.execute(text(
                        """
                        DELETE FROM sport_results
                        WHERE participant_id = :participant_id
                          AND phase_id = :phase_id
                          AND id != :keep_id
                        """
                    ), {
                        "participant_id": participant_id,
                        "phase_id": phase_id,
                        "keep_id": keep_id,
                    })
            connection.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_sport_result_participant_phase "
                "ON sport_results(participant_id, phase_id)"
            ))
    if "judge_login_ips" in inspect(engine).get_table_names():
        with engine.begin() as connection:
            connection.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_judge_login_ip "
                "ON judge_login_ips(judge_id, ip_address)"
            ))


def initialize_global_settings():
    with Session(engine) as db:
        if not db.query(GlobalSettings).first():
            db.add(GlobalSettings(id=1, is_started=False, is_paused=False))
            db.commit()
