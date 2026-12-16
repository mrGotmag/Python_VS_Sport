from fastapi import APIRouter
from fastapi import HTTPException
from fastapi import Request
from sqlalchemy.orm import Session
from app.database import engine
from app.dependencies import get_current_admin
from app.realtime import manager
from app.config import settings
from app.clock import utc_now
from app.models import GlobalSettings, Phase, SportResult, Team

router = APIRouter()

@router.post("/api/admin/phases/{phase_id}/edit")
async def admin_edit_phase(phase_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        data = await request.json()
        phase = db.get(Phase, phase_id)
        if not phase:
            raise HTTPException(404, "Фаза не найдена")

        if "task_id" in data:
            phase.task_id = data["task_id"]
        if "sport_name" in data:
            phase.sport_name = data["sport_name"]
        if "duration_seconds" in data:
            phase.duration_seconds = int(data["duration_seconds"])
        if "sport_direction" in data:
            phase.sport_direction = data["sport_direction"]

        db.commit()
        return {"status": "ok"}


@router.post("/api/admin/phases/reorder")
async def admin_reorder_phases(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        gs = db.query(GlobalSettings).first()
        if gs.is_started:
            raise HTTPException(400, "Нельзя менять порядок фаз после старта олимпиады!")
        data = await request.json()
        phase_ids = data.get("phase_ids", [])

        for idx, phase_id in enumerate(phase_ids):
            phase = db.get(Phase, phase_id)
            if phase:
                phase.order_index = idx
        db.commit()
        return {"status": "ok"}


@router.get("/api/admin/phases")
async def admin_get_phases(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        phases = db.query(Phase).order_by(Phase.order_index).all()
        return [{
            "id": phase.id,
            "order_index": phase.order_index,
            "type": phase.type,
            "task_id": phase.task_id,
            "sport_name": phase.sport_name,
            "sport_direction": phase.sport_direction,
            "duration_seconds": phase.duration_seconds
        } for phase in phases]


@router.post("/api/admin/phases")
async def admin_create_phase(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        data = await request.json()
        max_idx = max([phase.order_index for phase in db.query(Phase).all()] + [-1]) + 1

        if int(data.get("duration_seconds", 0)) <= 0:
            raise HTTPException(400, "Длительность фазы должна быть больше нуля")
        phase = Phase(
            order_index=max_idx,
            type=data.get("type", "task"),
            task_id=data.get("task_id"),
            sport_name=data.get("sport_name"),
            sport_direction=data.get("sport_direction", "more"),
            duration_seconds=int(data.get("duration_seconds", 1800))
        )

        db.add(phase)
        db.commit()
        return {"status": "ok"}


@router.post("/api/admin/phases/{phase_id}/delete")
async def admin_delete_phase(phase_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        phase = db.get(Phase, phase_id)
        if phase:
            db.query(SportResult).filter_by(phase_id=phase_id).delete()
            db.delete(phase)
            db.commit()

            remaining = db.query(Phase).order_by(Phase.order_index).all()
            for index, item in enumerate(remaining):
                item.order_index = index
            db.commit()
        return {"status": "ok"}


@router.post("/api/admin/phases/{phase_id}/start")
async def admin_start_phase(phase_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        gs = db.query(GlobalSettings).first()
        phase = db.get(Phase, phase_id)

        if not phase:
            raise HTTPException(404, "Фаза не найдена")

        data = await request.json()
        team_id = data.get("team_id")

        # Находим реальный индекс фазы (начиная с 0)
        phases = db.query(Phase).order_by(Phase.order_index).all()
        actual_index = next((i for i, p in enumerate(phases) if p.id == phase.id), 0)

        if team_id:
            # Запуск для ОДНОЙ команды
            team = db.get(Team, team_id)
            if not team: raise HTTPException(404, "Команда не найдена")

            team.current_phase_index = actual_index
            team.phase_started_at = utc_now()
            team.finished_at = None
            team.is_paused = False

            # ЛОГИКА: Разрешаем пройти global_limit фаз начиная с этой!
            team.phase_limit = actual_index + settings.max_phases_per_team

            if not team.started_at:
                team.started_at = utc_now()
        else:
            # Запуск для ВСЕХ команд
            gs.is_started = True
            gs.is_paused = False
            for t in db.query(Team).all():
                t.current_phase_index = actual_index
                t.finished_at = None
                t.is_paused = False

                # ЛОГИКА: Разрешаем пройти global_limit фаз начиная с этой!
                t.phase_limit = actual_index + settings.max_phases_per_team

                if t.started_at:
                    t.phase_started_at = utc_now()

        db.commit()
        await manager.broadcast("timer_changed")
        return {"status": "ok"}

