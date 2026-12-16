from fastapi import APIRouter
from fastapi import HTTPException
from fastapi import Request
from sqlalchemy.orm import Session
from app.database import engine
from app.dependencies import get_current_admin
from app.security import get_password_hash
import secrets
from app.models import Judge

router = APIRouter()

@router.get("/api/admin/judges")
async def admin_get_judges(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        judges = db.query(Judge).all()
        return [{"id": j.id, "name": j.name, "created_at": j.created_at.isoformat()} for j in judges]


@router.post("/api/admin/judges")
async def admin_create_judge(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        data = await request.json()
        name = data.get("name", "").strip()
        if not name: raise HTTPException(400, "Укажите имя судьи")

        new_password = f"{secrets.randbelow(10000):04d}"
        judge = Judge(name=name, password_hash=get_password_hash(new_password))
        db.add(judge)
        db.commit()
        return {"status": "ok", "password": new_password, "name": name}


@router.post("/api/admin/judges/{judge_id}/delete")
async def admin_delete_judge(judge_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        judge = db.get(Judge, judge_id)
        if judge:
            db.delete(judge)
            db.commit()
        return {"status": "ok"}

