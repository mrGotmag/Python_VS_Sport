from fastapi import HTTPException, Request
from sqlalchemy.orm import Session

from app.models import AdminUser, Judge, Participant, Team
from app.security import decode_token


def get_current_team(request: Request, db: Session):
    token = request.cookies.get("access_token")
    if not token:
        raise HTTPException(401, "Нет токена")
    payload = decode_token(token)
    if not payload or payload.get("role") != "team":
        raise HTTPException(401, "Неверный токен")
    team = db.get(Team, int(payload.get("sub")))
    if not team or not team.is_active:
        raise HTTPException(401, "Команда недоступна")
    return team


def get_current_participant(request: Request, db: Session):
    token = request.cookies.get("access_token")
    if not token:
        return None
    payload = decode_token(token)
    if not payload:
        return None
    participant_id = payload.get("participant_id")
    if participant_id:
        return db.get(Participant, int(participant_id))
    return None


def get_current_admin(request: Request, db: Session):
    token = request.cookies.get("access_token")
    if not token:
        raise HTTPException(401, "Нет токена")
    payload = decode_token(token)
    if not payload or payload.get("role") != "admin":
        raise HTTPException(403, "Нужен токен админа")
    return db.get(AdminUser, int(payload.get("sub")))


def get_current_judge(request: Request, db: Session):
    token = request.cookies.get("access_token")
    if not token:
        raise HTTPException(401, "Нет токена")
    payload = decode_token(token)
    if not payload or payload.get("role") != "judge":
        raise HTTPException(403, "Нужен токен судьи")
    return db.get(Judge, int(payload.get("sub")))
