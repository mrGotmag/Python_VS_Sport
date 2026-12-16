from fastapi import APIRouter
from fastapi import HTTPException
from fastapi.responses import JSONResponse
from fastapi.responses import RedirectResponse
from fastapi import Request
from sqlalchemy.orm import Session
from app.security import create_access_token
from app.database import engine
from app.security import get_password_hash
from app.locks import register_lock
import secrets
from app.config import settings
from app.clock import utc_now
from app.security import verify_password
from app.models import AdminUser, Judge, Organization, Participant, Team

router = APIRouter()

@router.get("/logout")
async def logout():
    res = RedirectResponse("/")
    res.delete_cookie("access_token")
    return res


@router.post("/api/setup")
async def setup_admin(request: Request):
    form = await request.form()
    pwd = (form.get("password") or "").strip()
    if len(pwd) < 5: raise HTTPException(400, "Пароль слишком короткий")
    with Session(engine) as db:
        if db.query(AdminUser).first(): raise HTTPException(400, "Админ уже создан")
        db.add(AdminUser(password_hash=get_password_hash(pwd)))
        db.commit()
    return JSONResponse({"status": "ok"})


@router.post("/api/login")
async def login(request: Request):
    form = await request.form()
    pwd = (form.get("password") or "").strip()
    with Session(engine) as db:
        admin = db.query(AdminUser).first()
        if admin and verify_password(pwd, admin.password_hash):
            token = create_access_token({"sub": admin.id, "role": "admin"})
            res = JSONResponse({"status": "ok", "role": "admin"})
            res.set_cookie("access_token", token, httponly=True)
            return res

        # Проверка судьи
        matched_judge = next((j for j in db.query(Judge).all() if verify_password(pwd, j.password_hash)), None)
        if matched_judge:
            token = create_access_token({"sub": matched_judge.id, "role": "judge"})
            res = JSONResponse({"status": "ok", "role": "judge"})
            res.set_cookie("access_token", token, httponly=True)
            return res

        # Проверка входа участника по персональному коду
        participant = db.query(Participant).filter(Participant.login_code == pwd).first()
        if participant:
            team = db.get(Team, participant.team_id)
            if not team or not team.is_active:
                raise HTTPException(401, "Команда недоступна")
            # ДОБАВЛЯЕМ participant_id В ТОКЕН:
            token = create_access_token({"sub": team.id, "participant_id": participant.id, "role": "team"})
            res = JSONResponse({"status": "ok", "role": "team"})
            res.set_cookie("access_token", token, httponly=True)
            return res

        matched_org = next((o for o in db.query(Organization).all() if verify_password(pwd, o.password_hash)), None)
        if not matched_org: raise HTTPException(401, "Неверный пароль")

        team = db.query(Team).filter(Team.organization_id == matched_org.id).first()
        if not team:
            team = Team(name=f"Команда {matched_org.name}", organization_id=matched_org.id)
            db.add(team)
            db.commit()
            db.refresh(team)

        token = create_access_token({"sub": team.id, "role": "team"})
        res = JSONResponse({"status": "ok", "role": "team"})
        res.set_cookie("access_token", token, httponly=True)
        return res


@router.post("/api/public/register")
async def public_register(request: Request):
    form = await request.form()
    name = (form.get("name") or "").strip()
    email = (form.get("email") or "").strip().lower()

    if len(name) < 2:
        raise HTTPException(400, "Имя слишком короткое")
    if "@" not in email or len(email) < 5:
        raise HTTPException(400, "Некорректный email")

    with register_lock:
        with Session(engine) as db:
            if db.query(Participant).filter(Participant.email == email).first():
                raise HTTPException(400, "Этот email уже зарегистрирован")

            # Ищем открытую команду (где < 5 человек, еще не стартовала и не завершилась)
            open_team = None
            for t in db.query(Team).filter(
                    Team.is_full == False, Team.started_at == None, Team.finished_at == None
            ).order_by(Team.created_at).all():
                cnt = db.query(Participant).filter(Participant.team_id == t.id).count()
                limit = t.max_size or settings.team_size
                if cnt < limit:
                    open_team = t
                    break

            if open_team is None:
                # Создаём новую команду
                org_name = f"Команда {utc_now().strftime('%H%M%S')}"
                org = Organization(name=org_name, password_hash=get_password_hash(secrets.token_urlsafe(6)))
                db.add(org)
                db.flush()
                open_team = Team(name=org_name, organization_id=org.id, is_active=True)
                db.add(open_team)
                db.flush()

            # Генерируем уникальный код для участника
            login_code = secrets.token_urlsafe(6)
            while db.query(Participant).filter(Participant.login_code == login_code).first():
                login_code = secrets.token_urlsafe(6)

            db.add(Participant(name=name, email=email, login_code=login_code, team_id=open_team.id))
            db.flush()

            # Проверяем, набралась ли команда
            cnt = db.query(Participant).filter(Participant.team_id == open_team.id).count()
            limit = open_team.max_size or settings.team_size
            if cnt >= limit:
                open_team.is_full = True

            db.commit()
            return {
                "status": "ok",
                "login_code": login_code,
                "team_name": open_team.name,
                "team_size": cnt,
                "team_max": settings.team_size
            }

