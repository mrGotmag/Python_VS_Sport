from fastapi import APIRouter
from fastapi import HTTPException
from fastapi.responses import JSONResponse
from fastapi.responses import RedirectResponse
from fastapi import Request
from sqlalchemy.orm import Session
from app.security import create_access_token, decode_token
from app.database import engine
from app.security import get_password_hash
from app.locks import register_lock
import secrets
import asyncio
from app.config import settings
from app.clock import utc_now
from app.security import verify_password
from app.models import AdminUser, Judge, JudgeLoginIP, Organization, Participant, Team
from threading import Lock
from time import monotonic
from app.realtime import manager

router = APIRouter()

_LOGIN_ATTEMPTS: dict[str, list[float]] = {}
_LOGIN_ATTEMPTS_LOCK = Lock()
_LOGIN_WINDOW_SECONDS = 10 * 60
_LOGIN_MAX_ATTEMPTS = 5


def _client_key(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _login_allowed(request: Request) -> bool:
    key = _client_key(request)
    now = monotonic()
    with _LOGIN_ATTEMPTS_LOCK:
        attempts = _LOGIN_ATTEMPTS.get(key, [])
        attempts = [timestamp for timestamp in attempts if now - timestamp < _LOGIN_WINDOW_SECONDS]
        if len(attempts) >= _LOGIN_MAX_ATTEMPTS:
            _LOGIN_ATTEMPTS[key] = attempts
            return False
        attempts.append(now)
        _LOGIN_ATTEMPTS[key] = attempts
        return True


def _reset_login_attempts(request: Request) -> None:
    key = _client_key(request)
    with _LOGIN_ATTEMPTS_LOCK:
        _LOGIN_ATTEMPTS.pop(key, None)


def _login_attempt_count(request: Request) -> int:
    key = _client_key(request)
    now = monotonic()
    with _LOGIN_ATTEMPTS_LOCK:
        attempts = [
            timestamp
            for timestamp in _LOGIN_ATTEMPTS.get(key, [])
            if now - timestamp < _LOGIN_WINDOW_SECONDS
        ]
        return len(attempts)


def _set_auth_cookie(response: JSONResponse, token: str) -> JSONResponse:
    response.set_cookie(
        "access_token",
        token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
    return response


def _set_pending_cookie(response: JSONResponse, judge_id: int, ip_address: str) -> JSONResponse:
    token = create_access_token({
        "sub": judge_id,
        "role": "judge_pending",
        "ip": ip_address,
    })
    response.set_cookie(
        "judge_pending",
        token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
    return response


def _get_client_ip(request: Request) -> str:
    if request.client:
        return request.client.host.strip()[:45]
    return "unknown"

@router.get("/logout")
async def logout():
    res = RedirectResponse("/")
    res.delete_cookie(
        "access_token",
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
    res.delete_cookie(
        "judge_pending",
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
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


@router.post("/api/judge-ip/status")
async def judge_ip_status(request: Request):
    ip_address = _get_client_ip(request)
    pending_token = request.cookies.get("judge_pending")
    payload = decode_token(pending_token) if pending_token else None
    if not payload or payload.get("role") != "judge_pending":
        raise HTTPException(401, "Ожидание подтверждения не найдено")
    if payload.get("ip") != ip_address:
        raise HTTPException(403, "Сессия подтверждения создана с другого IP")

    judge_id = int(payload.get("sub"))

    with Session(engine) as db:
        matched_judge = db.get(Judge, judge_id)
        if not matched_judge:
            raise HTTPException(404, "Судья не найден")

        ip_record = db.query(JudgeLoginIP).filter(
            JudgeLoginIP.judge_id == matched_judge.id,
            JudgeLoginIP.ip_address == ip_address,
        ).first()

        if not ip_record:
            raise HTTPException(404, "Заявка подтверждения IP не найдена")
        if ip_record.status == "pending":
            raise HTTPException(202, "Ожидание подтверждения администратора")
        if ip_record.status == "rejected":
            raise HTTPException(403, "Вход с этого IP-адреса отклонён")
        if ip_record.status != "approved":
            raise HTTPException(409, "Неизвестный статус подтверждения IP")

        token = create_access_token({"sub": matched_judge.id, "role": "judge"})
        res = JSONResponse({"status": "ok", "role": "judge"})
        res.delete_cookie(
            "judge_pending",
            secure=settings.cookie_secure,
            samesite=settings.cookie_samesite,
        )
        _reset_login_attempts(request)
        return _set_auth_cookie(res, token)


@router.post("/api/login")
async def login(request: Request):
    form = await request.form()
    pwd = (form.get("password") or "").strip()
    if not _login_allowed(request):
        raise HTTPException(
            429,
            "Слишком много попыток входа",
            headers={"Retry-After": str(_LOGIN_WINDOW_SECONDS)},
        )
    with Session(engine) as db:
        admin = db.query(AdminUser).first()
        if admin and verify_password(pwd, admin.password_hash):
            token = create_access_token({"sub": admin.id, "role": "admin"})
            res = JSONResponse({"status": "ok", "role": "admin"})
            _reset_login_attempts(request)
            return _set_auth_cookie(res, token)

        # Проверка судьи
        matched_judge = next((j for j in db.query(Judge).all() if verify_password(pwd, j.password_hash)), None)
        if matched_judge:
            ip_address = _get_client_ip(request)
            ip_record = db.query(JudgeLoginIP).filter(
                JudgeLoginIP.judge_id == matched_judge.id,
                JudgeLoginIP.ip_address == ip_address,
            ).first()

            if ip_record is None:
                ip_record = JudgeLoginIP(
                    judge_id=matched_judge.id,
                    ip_address=ip_address,
                    status="pending",
                )
                db.add(ip_record)
                db.commit()
                await manager.broadcast("judge_ip_pending")
                res = JSONResponse(
                    {
                        "status": "pending",
                        "detail": "Новый IP-адрес ожидает подтверждения администратора",
                    },
                    status_code=403,
                )
                return _set_pending_cookie(res, matched_judge.id, ip_address)

            if ip_record.status == "pending":
                res = JSONResponse(
                    {
                        "status": "pending",
                        "detail": "Вход с этого IP-адреса ожидает подтверждения администратора",
                    },
                    status_code=403,
                )
                return _set_pending_cookie(res, matched_judge.id, ip_address)
            if ip_record.status != "approved":
                raise HTTPException(403, "Вход с этого IP-адреса отклонён")

            token = create_access_token({"sub": matched_judge.id, "role": "judge"})
            res = JSONResponse({"status": "ok", "role": "judge"})
            _reset_login_attempts(request)
            return _set_auth_cookie(res, token)

        # Проверка входа участника по персональному коду
        participant = db.query(Participant).filter(Participant.login_code == pwd).first()
        if participant:
            team = db.get(Team, participant.team_id)
            if not team or not team.is_active:
                await asyncio.sleep(min(5, 0.5 * _login_attempt_count(request)))
                raise HTTPException(401, "Команда недоступна")
            # ДОБАВЛЯЕМ participant_id В ТОКЕН:
            token = create_access_token({"sub": team.id, "participant_id": participant.id, "role": "team"})
            res = JSONResponse({"status": "ok", "role": "team"})
            _reset_login_attempts(request)
            return _set_auth_cookie(res, token)

        matched_org = next((o for o in db.query(Organization).all() if verify_password(pwd, o.password_hash)), None)
        if not matched_org:
            await asyncio.sleep(min(5, 0.5 * _login_attempt_count(request)))
            raise HTTPException(401, "Неверный пароль")

        team = db.query(Team).filter(Team.organization_id == matched_org.id).first()
        if not team:
            team = Team(name=f"Команда {matched_org.name}", organization_id=matched_org.id)
            db.add(team)
            db.commit()
            db.refresh(team)

        token = create_access_token({"sub": team.id, "role": "team"})
        res = JSONResponse({"status": "ok", "role": "team"})
        _reset_login_attempts(request)
        return _set_auth_cookie(res, token)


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

