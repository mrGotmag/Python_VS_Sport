from fastapi import APIRouter
from fastapi.responses import HTMLResponse
from fastapi import HTTPException
from fastapi.responses import RedirectResponse
from fastapi import Request
from sqlalchemy.orm import Session
from app.security import decode_token
from app.database import engine
from app.dependencies import get_current_judge
from app.realtime import manager
from app.web import templates
from app.models import Participant, Phase, SportResult, Team
import math

router = APIRouter()

@router.get("/staff", response_class=HTMLResponse)
async def staff_page(request: Request):
    token = request.cookies.get("access_token")
    if not token: return RedirectResponse("/")
    payload = decode_token(token)
    if not payload or payload.get("role") != "judge": return RedirectResponse("/")
    return templates.TemplateResponse("staff.html", {"request": request})


@router.get("/api/staff/sport_data")
async def get_staff_sport_data(request: Request):
    with Session(engine) as db:
        get_current_judge(request, db)
        phases = db.query(Phase).filter(Phase.type == "sport").order_by(Phase.order_index).all()
        participants = db.query(Participant).all()
        teams = {t.id: t.name for t in db.query(Team).all()}
        results = db.query(SportResult).order_by(SportResult.id).all()

        return {
            "phases": [{"id": p.id, "sport_name": p.sport_name, "sport_direction": p.sport_direction} for p in phases],
            "participants": [
                {"id": p.id, "name": p.name, "team_name": teams.get(p.team_id, "—")}
                for p in participants
            ],
            "results": [{"participant_id": r.participant_id, "phase_id": r.phase_id, "attempts": r.attempts} for r in
                        results if r.participant_id]
        }


@router.post("/api/staff/sport_result")
async def save_staff_sport_result(request: Request):
    with Session(engine) as db:
        get_current_judge(request, db)
        data = await request.json()
        participant_id = data.get("participant_id")
        phase_id = data.get("phase_id")
        raw_attempts = data.get("attempts", 0)
        if isinstance(raw_attempts, str):
            raw_attempts = raw_attempts.strip().replace(",", ".")
        try:
            attempts = float(raw_attempts)
        except (TypeError, ValueError, OverflowError):
            raise HTTPException(400, "Результат должен быть числом")
        if not math.isfinite(attempts):
            raise HTTPException(400, "Результат должен быть конечным числом")

        participant = db.get(Participant, participant_id)
        if not participant: raise HTTPException(404, "Участник не найден")

        phase = db.get(Phase, phase_id)
        if not phase: raise HTTPException(404, "Фаза не найдена")
        if phase.type != "sport":
            raise HTTPException(400, "Результат можно сохранить только для спортивной фазы")

        existing_rows = db.query(SportResult).filter_by(
            participant_id=participant_id,
            phase_id=phase_id,
        ).order_by(SportResult.id.desc()).all()
        if existing_rows:
            existing_rows[0].attempts = attempts
            for duplicate in existing_rows[1:]:
                db.delete(duplicate)
        else:
            db.add(SportResult(
                team_id=participant.team_id,
                participant_id=participant.id,
                phase_id=phase_id,
                exercise_name=phase.sport_name,
                attempts=attempts
            ))

        db.commit()
        await manager.broadcast("update_rating")
        return {"status": "ok"}


@router.post("/api/staff/phase/{phase_id}/direction")
async def staff_change_direction(phase_id: int, request: Request):
    with Session(engine) as db:
        get_current_judge(request, db)
        data = await request.json()
        new_dir = data.get("direction")
        if new_dir not in ("more", "less"):
            raise HTTPException(400, "Неверное направление")

        phase = db.get(Phase, phase_id)
        if not phase:
            raise HTTPException(404, "Фаза не найдена")

        phase.sport_direction = new_dir
        db.commit()

        await manager.broadcast("sport_direction_changed")

        return {"status": "ok"}

