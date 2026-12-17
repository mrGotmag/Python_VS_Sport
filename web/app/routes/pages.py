from fastapi import APIRouter
from fastapi.responses import HTMLResponse
from fastapi.responses import RedirectResponse
from fastapi import Request
from sqlalchemy.orm import Session
from app.database import engine
from app.web import templates
from app.models import AdminUser, Team
from app.security import decode_token

router = APIRouter()

@router.get("/", response_class=HTMLResponse)
async def index(request: Request):
    with Session(engine) as db:
        if not db.query(AdminUser).first(): return RedirectResponse("/setup")
    return templates.TemplateResponse("login.html", {"request": request})


@router.get("/setup", response_class=HTMLResponse)
async def setup_page(request: Request):
    with Session(engine) as db:
        if db.query(AdminUser).first(): return RedirectResponse("/")
    return templates.TemplateResponse("setup.html", {"request": request})


@router.get("/register", response_class=HTMLResponse)
async def register_page(request: Request):
    return templates.TemplateResponse("register.html", {"request": request})


@router.get("/judge-ip-pending", response_class=HTMLResponse)
async def judge_ip_pending_page(request: Request):
    pending_token = request.cookies.get("judge_pending")
    payload = decode_token(pending_token) if pending_token else None
    if not payload or payload.get("role") != "judge_pending":
        return RedirectResponse("/")
    return templates.TemplateResponse("judge_ip_pending.html", {"request": request})


@router.get("/team", response_class=HTMLResponse)
async def team_page(request: Request):
    token = request.cookies.get("access_token")
    if not token:
        return RedirectResponse("/")

    payload = decode_token(token)
    if not payload or payload.get("role") != "team":
        return RedirectResponse("/")

    return templates.TemplateResponse("team.html", {"request": request})


@router.get("/results", response_class=HTMLResponse)
async def results_page(request: Request):
    token = request.cookies.get("access_token")
    if not token:
        return RedirectResponse("/")

    payload = decode_token(token)
    if not payload or payload.get("role") != "team":
        return RedirectResponse("/")

    # Проверяем: команда реально финишировала?
    with Session(engine) as db:
        team = db.get(Team, int(payload.get("sub")))
        if not team:
            return RedirectResponse("/")
        if team.finished_at is None:
            # ещё не финишировала — обратно в кабинет
            return RedirectResponse("/team")

    return templates.TemplateResponse("results.html", {"request": request})


@router.get("/admin", response_class=HTMLResponse)
async def admin_page(request: Request):
    token = request.cookies.get("access_token")
    if not token:
        return RedirectResponse("/")

    payload = decode_token(token)
    if not payload or payload.get("role") != "admin":
        return RedirectResponse("/")

    return templates.TemplateResponse("admin.html", {"request": request})

