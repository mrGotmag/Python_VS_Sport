from fastapi import APIRouter
from fastapi import HTTPException
from fastapi import Request
from sqlalchemy.orm import Session
from app.database import engine
from app.dependencies import get_current_admin
from app.security import get_password_hash, verify_password
import secrets
from app.models import Judge, JudgeLoginIP
from app.realtime import manager
from app.clock import utc_now

router = APIRouter()

@router.get("/api/admin/judges")
async def admin_get_judges(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        judges = db.query(Judge).all()
        return [{"id": j.id, "name": j.name, "created_at": j.created_at.isoformat()} for j in judges]


@router.get("/api/admin/judge-ip-requests")
async def admin_get_judge_ip_requests(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        records = db.query(JudgeLoginIP).order_by(
            JudgeLoginIP.created_at.desc()
        ).all()
        judges = {judge.id: judge.name for judge in db.query(Judge).all()}
        return [
            {
                "id": record.id,
                "judge_id": record.judge_id,
                "judge_name": judges.get(record.judge_id, "Удалённый судья"),
                "ip_address": record.ip_address,
                "status": record.status,
                "created_at": record.created_at.isoformat(),
            }
            for record in records
        ]


@router.post("/api/admin/judge-ip-requests/{request_id}/approve")
async def admin_approve_judge_ip(request_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        record = db.get(JudgeLoginIP, request_id)
        if not record:
            raise HTTPException(404, "Заявка не найдена")
        record.status = "approved"
        record.approved_at = utc_now()
        db.commit()
        await manager.broadcast("judge_ip_pending")
        return {"status": "ok"}


@router.post("/api/admin/judge-ip-requests/{request_id}/reject")
async def admin_reject_judge_ip(request_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        record = db.get(JudgeLoginIP, request_id)
        if not record:
            raise HTTPException(404, "Заявка не найдена")
        record.status = "rejected"
        db.commit()
        await manager.broadcast("judge_ip_pending")
        return {"status": "ok"}


@router.post("/api/admin/judges")
async def admin_create_judge(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        data = await request.json()
        name = data.get("name", "").strip()
        if not name: raise HTTPException(400, "Укажите имя судьи")

        existing_hashes = [judge.password_hash for judge in db.query(Judge).all()]
        while True:
            new_password = f"{secrets.randbelow(10000):04d}"
            if all(
                not verify_password(new_password, password_hash)
                for password_hash in existing_hashes
            ):
                break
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
            db.query(JudgeLoginIP).filter(
                JudgeLoginIP.judge_id == judge_id
            ).delete(synchronize_session=False)
            db.delete(judge)
            db.commit()
        return {"status": "ok"}

