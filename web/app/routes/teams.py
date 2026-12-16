from fastapi import APIRouter
from fastapi import HTTPException
from fastapi import Request
from sqlalchemy.orm import Session
from datetime import datetime
from app.database import engine
from app.dependencies import get_current_admin
from app.security import get_password_hash
from app.realtime import manager
import secrets
from app.config import settings
from datetime import timezone
from app.clock import utc_now
from app.models import Organization, Participant, Phase, SportResult, Submission, Team

router = APIRouter()


def _prepare_participants(db: Session, participants):
    if not isinstance(participants, list):
        raise HTTPException(400, "Неверный список участников")

    entries = []
    emails = set()
    for participant in participants:
        if not isinstance(participant, dict):
            raise HTTPException(400, "Неверные данные участника")

        name = participant.get("name")
        email = participant.get("email")
        name = name.strip() if isinstance(name, str) else ""
        email = email.strip().lower() if isinstance(email, str) else ""
        if not name and not email:
            continue
        if not name or not email:
            raise HTTPException(400, "Укажите имя и email участника")
        if email in emails or db.query(Participant).filter(Participant.email == email).first():
            raise HTTPException(400, f"Участник с email {email} уже существует")

        emails.add(email)
        entries.append({"name": name, "email": email})
    return entries


def _add_participants(db: Session, team: Team, entries):
    created = []
    for entry in entries:
        code = secrets.token_urlsafe(6)
        while db.query(Participant).filter(Participant.login_code == code).first():
            code = secrets.token_urlsafe(6)

        db.add(Participant(
            name=entry["name"],
            email=entry["email"],
            login_code=code,
            team_id=team.id,
        ))
        created.append({
            "name": entry["name"],
            "email": entry["email"],
            "login_code": code,
        })
    return created


def _parse_scheduled_start(value):
    if not value:
        return None
    try:
        scheduled_start = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if scheduled_start.tzinfo:
            scheduled_start = scheduled_start.astimezone(timezone.utc).replace(tzinfo=None)
        return scheduled_start
    except (TypeError, ValueError):
        raise HTTPException(400, "Неверный формат времени")


@router.post("/api/admin/teams")
async def admin_create_team(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        data = await request.json()
        team_name = data.get("name")
        team_name = team_name.strip() if isinstance(team_name, str) else ""
        if not team_name:
            raise HTTPException(400, "Укажите название")
        participants = _prepare_participants(db, data.get("participants", []))

        if db.query(Organization).filter(Organization.name == team_name).first():
            raise HTTPException(400, "Команда с таким названием уже существует")

        org = Organization(name=team_name, password_hash=get_password_hash(secrets.token_urlsafe(6)))
        db.add(org)
        db.flush()
        team = Team(
            name=team_name,
            organization_id=org.id,
            is_active=True,
            scheduled_start_at=_parse_scheduled_start(data.get("scheduled_start_at")),
        )
        db.add(team)
        db.flush()

        created_participants = _add_participants(db, team, participants)

        limit = team.max_size or settings.team_size
        if len(created_participants) >= limit:
            team.is_full = True

        db.commit()
        return {"status": "ok", "team_name": team_name, "participants": created_participants}


@router.post("/api/admin/teams/{team_id}/participants")
async def admin_add_team_participants(team_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        team = db.get(Team, team_id)
        if not team:
            raise HTTPException(404, "Команда не найдена")

        data = await request.json()
        participants = _prepare_participants(db, data.get("participants", []))
        if not participants:
            raise HTTPException(400, "Добавьте хотя бы одного участника")

        count = db.query(Participant).filter(Participant.team_id == team.id).count()
        limit = team.max_size or settings.team_size
        if count + len(participants) > limit:
            raise HTTPException(400, f"В команде можно разместить максимум {limit} участников")

        created_participants = _add_participants(db, team, participants)
        team.is_full = count + len(created_participants) >= limit
        db.commit()
        return {"status": "ok", "participants": created_participants}


@router.post("/api/admin/teams/{team_id}/force_start")
async def admin_force_start_team(team_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        team = db.get(Team, team_id)
        if not team: raise HTTPException(404)

        team.force_started = True

        if team.started_at is None:
            team.started_at = utc_now()
            team.current_phase_index = 0
            team.phase_started_at = utc_now()
        db.commit()
        await manager.broadcast("timer_changed")
        return {"status": "ok"}


@router.post("/api/admin/teams/{team_id}/delete")
async def admin_delete_team(team_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        team = db.get(Team, team_id)
        if not team: raise HTTPException(404, "Команда не найдена")
        org = db.get(Organization, team.organization_id)
        db.query(Submission).filter_by(team_id=team.id).delete()
        db.query(SportResult).filter_by(team_id=team.id).delete()
        db.query(Participant).filter_by(team_id=team.id).delete()
        db.delete(team)
        if org: db.delete(org)
        db.commit()
        await manager.broadcast("update_rating")
        return {"status": "ok"}


@router.post("/api/admin/teams/{team_id}/settings")
async def admin_team_settings(team_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        team = db.get(Team, team_id)
        if not team:
            raise HTTPException(404, "Команда не найдена")
        data = await request.json()

        if "max_size" in data:
            team.max_size = int(data["max_size"]) if data["max_size"] else None
            cnt = db.query(Participant).filter(Participant.team_id == team.id).count()
            limit = team.max_size or settings.team_size
            team.is_full = cnt >= limit

        if "start_phase_index" in data:
            idx = int(data["start_phase_index"])
            phases = db.query(Phase).order_by(Phase.order_index).all()
            if 0 <= idx < len(phases):
                team.current_phase_index = idx
                if team.started_at:
                    team.phase_started_at = utc_now()
                    team.finished_at = None
                    # Учитываем end_phase_index
                    end_idx = team.end_phase_index if team.end_phase_index is not None else len(phases) - 1
                    team.phase_limit = end_idx + 1

        # ОБРАБОТКА end_phase_index
        if "end_phase_index" in data:
            end_idx = data["end_phase_index"]
            if end_idx is not None:
                team.end_phase_index = int(end_idx)
                # Пересчитываем phase_limit
                if team.started_at:
                    team.phase_limit = team.end_phase_index + 1
            else:
                team.end_phase_index = None
                team.phase_limit = 0  # Сбрасываем лимит

        if "scheduled_start_at" in data:
            team.scheduled_start_at = _parse_scheduled_start(data["scheduled_start_at"])

        if data.get("start_now"):
            team.started_at = utc_now()
            team.phase_started_at = utc_now()
            team.finished_at = None
            team.is_paused = False
            team.scheduled_start_at = None
            phases = db.query(Phase).order_by(Phase.order_index).all()
            end_idx = team.end_phase_index if team.end_phase_index is not None else len(phases) - 1
            team.phase_limit = end_idx + 1

        db.commit()
        await manager.broadcast("timer_changed")
        return {"status": "ok"}


@router.post("/api/admin/teams/{team_id}/finish")
async def admin_force_finish_team(team_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        team = db.get(Team, team_id)
        if not team:
            raise HTTPException(404)
        team.finished_at = utc_now()
        db.commit()
        await manager.broadcast("timer_changed")
        return {"status": "ok"}


@router.post("/api/admin/teams/{team_id}/reset")
async def admin_reset_team(team_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        team = db.get(Team, team_id)
        if not team:
            raise HTTPException(404)
        team.started_at = None
        team.phase_started_at = None
        team.current_phase_index = 0
        team.finished_at = None
        team.is_paused = False
        team.paused_at = None
        team.scheduled_start_at = None
        team.phase_limit = 0
        team.force_started = False
        db.commit()
        await manager.broadcast("timer_changed")
        return {"status": "ok"}


@router.post("/api/admin/participants/{participant_id}/delete")
async def admin_delete_participant(participant_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        p = db.get(Participant, participant_id)
        if not p:
            raise HTTPException(404)
        team = db.get(Team, p.team_id)
        db.query(Submission).filter_by(participant_id=participant_id).delete()
        db.query(SportResult).filter_by(participant_id=participant_id).delete()
        db.delete(p)
        db.commit()
        if team:
            cnt = db.query(Participant).filter(Participant.team_id == team.id).count()
            limit = team.max_size or settings.team_size
            team.is_full = cnt >= limit
            db.commit()
        await manager.broadcast("update_rating")
        return {"status": "ok"}

