from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.database import initialize_database, initialize_global_settings
from app.task_sync import cleanup_temp_folders, sync_tasks_from_disk
from app.web import STATIC_DIR
from app.routes import (
    admin,
    auth,
    judges,
    leaderboard,
    pages,
    phases,
    realtime,
    results,
    staff,
    submissions,
    tasks,
    team,
    teams,
)

app = FastAPI(title=settings.app_name)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

for route_module in (
    realtime,
    pages,
    auth,
    team,
    leaderboard,
    submissions,
    admin,
    teams,
    judges,
    tasks,
    phases,
    results,
    staff,
):
    app.include_router(route_module.router)

initialize_database()
sync_tasks_from_disk()
cleanup_temp_folders()
initialize_global_settings()
