"""
Все настройки читаются из .env один раз при импорте.

Использование:
    from config import settings
    settings.tasks_dir
    settings.default_time_limit_sec
"""

from __future__ import annotations

import multiprocessing as mp
import os
from pathlib import Path

from dotenv import load_dotenv
from pydantic_settings import BaseSettings, SettingsConfigDict


# Загружаем .env из корня проекта (рядом с main.py)
_PROJECT_ROOT = Path(__file__).resolve().parent.parent
_ENV_FILE = _PROJECT_ROOT / ".env"
load_dotenv(_ENV_FILE)


def _get_str(key: str, default: str) -> str:
    v = os.getenv(key)
    return v if v not in (None, "") else default


def _get_int(key: str, default: int) -> int:
    v = os.getenv(key)
    if v in (None, ""):
        return default
    try:
        return int(v)
    except ValueError as e:
        raise ValueError(f".env: {key} должно быть целым, получено {v!r}") from e


def _get_float(key: str, default: float) -> float:
    v = os.getenv(key)
    if v in (None, ""):
        return default
    try:
        return float(v)
    except ValueError as e:
        raise ValueError(f".env: {key} должно быть числом, получено {v!r}") from e


def _get_bool(key: str, default: bool) -> bool:
    v = os.getenv(key)
    if v in (None, ""):
        return default
    v = v.strip().lower()
    if v in ("1", "true", "yes", "on"):
        return True
    if v in ("0", "false", "no", "off"):
        return False
    raise ValueError(f".env: {key} должно быть bool, получено {v!r}")


def _get_path(key: str, default: str) -> Path:
    p = Path(_get_str(key, default))
    return p if p.is_absolute() else _PROJECT_ROOT / p


class Settings(BaseSettings):
    # ВАЖНО: env_prefix отключает автоматическое чтение env-переменных
    # в pydantic-settings. Все значения уже прочитаны через _get_* выше
    # (с корректным разрешением относительных путей от _PROJECT_ROOT).
    #
    # Без этого pydantic-settings перезапишет, например, tasks_dir
    # относительным "orcestrator/tasks" из .env — и абсолютный путь
    # потеряется (см. _get_path).
    #
    # Если в будущем понадобится переопределять настройки через env
    # на уровне pydantic — используйте префикс CONTEST_CHECKER_,
    # например CONTEST_CHECKER_TASKS_DIR=/abs/path.
    model_config = SettingsConfigDict(
        env_prefix="CONTEST_CHECKER_",
        extra="ignore",
    )

    # ---------- пути ----------
    tasks_dir: Path = _get_path("TASKS_DIR", "orcestrator/tasks")
    logs_dir: Path = _get_path("LOGS_DIR", "orcestrator/logs")
    report_json: Path = _get_path("REPORT_JSON", "orcestrator/logs/report.json")

    solution_name: str = _get_str("SOLUTION_NAME", "solution.py")
    tests_name: str = _get_str("TESTS_NAME", "tests.json")
    task_name: str = _get_str("TASK_NAME", "task.txt")

    # ---------- логи ----------
    session_log_name: str = _get_str("SESSION_LOG_NAME", "session.log")
    crash_log_name: str = _get_str("CRASH_LOG_NAME", "crash.log")
    log_max_bytes: int = _get_int("LOG_MAX_BYTES", 10 * 1024 * 1024)
    log_backup_count: int = _get_int("LOG_BACKUP_COUNT", 5)
    session_console_level: str = _get_str("SESSION_CONSOLE_LEVEL", "INFO").upper()
    crash_console_level: str = _get_str("CRASH_CONSOLE_LEVEL", "WARNING").upper()

    # ---------- чтение кода ----------
    max_code_size_bytes: int = _get_int("MAX_CODE_SIZE_BYTES", 1_000_000)

    # ---------- запуск ----------
    default_time_limit_sec: float = _get_float("DEFAULT_TIME_LIMIT_SEC", 2.0)
    default_memory_limit_mb: int = _get_int("DEFAULT_MEMORY_LIMIT_MB", 256)
    batch_isolated: bool = _get_bool("BATCH_ISOLATED", True)
    batch_max_forks: int = _get_int("BATCH_MAX_FORKS", 4)
    batch_extra_timeout_sec: float = _get_float("BATCH_EXTRA_TIMEOUT_SEC", 5.0)
    max_output_bytes: int = _get_int("MAX_OUTPUT_BYTES", 1_000_000)
    batch_sandbox_image: str = _get_str("BATCH_SANDBOX_IMAGE", "python:3.12-slim")

    # ---------- проверка ----------
    check_strip_trailing: bool = _get_bool("CHECK_STRIP_TRAILING", True)

    # ---------- пул ----------
    max_workers: int = _get_int("MAX_WORKERS", 8)

    @property
    def default_workers(self) -> int:
        raw = os.getenv("DEFAULT_WORKERS", "").strip()
        if raw:
            try:
                return max(1, int(raw))
            except ValueError as e:
                raise ValueError(
                    f".env: DEFAULT_WORKERS должно быть целым, получено {raw!r}"
                ) from e
        return max(1, min(mp.cpu_count(), self.max_workers))


settings = Settings()