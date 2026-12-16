from fastapi import APIRouter
from fastapi import HTTPException
from fastapi import Request
from sqlalchemy.orm import Session
from app.clock import dt_to_iso_utc
from app.database import engine
from app.dependencies import get_current_admin
from app.realtime import manager
from app.config import settings
from datetime import timedelta
from app.clock import utc_now
from app.models import GlobalSettings, Participant, Phase, SportResult, Submission, Team

router = APIRouter()

@router.get("/api/admin/stats")
async def admin_stats(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        gs = db.query(GlobalSettings).first()
        teams = db.query(Team).all()
        phases = db.query(Phase).order_by(Phase.order_index).all()
        participants = db.query(Participant).all()

        participants_data = []
        for p in participants:
            subs = db.query(Submission).filter_by(participant_id=p.id).all()
            best_subs = {}
            for s in subs:
                if s.task_id not in best_subs or (s.score or 0) > (best_subs[s.task_id].score or 0):
                    best_subs[s.task_id] = s

            code_score = sum((s.score or 0) for s in best_subs.values())

            # Считаем время и память ТОЛЬКО для задач, где есть баллы > 0
            valid_times = [s.time_ms for s in best_subs.values() if (s.score or 0) > 0 and s.time_ms is not None]
            valid_mems = [s.memory_mb for s in best_subs.values() if (s.score or 0) > 0 and s.memory_mb is not None]

            best_time = min(valid_times) if valid_times else 999999
            best_mem = min(valid_mems) if valid_mems else 999999

            participants_data.append({
                "id": p.id, "name": p.name, "team_id": p.team_id,
                "team_name": next((t.name for t in teams if t.id == p.team_id), "—"),
                "score": code_score, "best_time": best_time, "best_mem": best_mem,
            })

        sorted_py = sorted(participants_data, key=lambda p: (-p["score"], p["best_time"], p["best_mem"]))
        for idx, p in enumerate(sorted_py):
            p["place_python"] = idx + 1

        sport_phases = [p for p in phases if p.type == "sport"]
        sport_ranks_sum = {p.id: 0 for p in participants}

        for sp in sport_phases:
            results = db.query(SportResult).filter_by(phase_id=sp.id).all()
            res_dict = {r.participant_id: r.attempts for r in results if r.participant_id}

            def sport_sort_key(p):
                val = res_dict.get(p.id, None)
                # Все, у кого нет результата, отправляются в конец списка
                if val is None: return (1, 0)
                return (0, -val if sp.sport_direction == 'more' else val)

            sorted_sp = sorted(participants, key=sport_sort_key)
            current_rank = 1
            for i, p in enumerate(sorted_sp):
                if i > 0:
                    prev_val = res_dict.get(sorted_sp[i - 1].id, None)
                    curr_val = res_dict.get(p.id, None)
                    # Если результаты отличаются - меняем ранг. Если оба None - ранг не меняется!
                    if curr_val != prev_val:
                        current_rank = i + 1
                sport_ranks_sum[p.id] += current_rank

        sorted_sport = sorted(participants, key=lambda p: sport_ranks_sum[p.id])
        participant_place_sport = {p.id: idx + 1 for idx, p in enumerate(sorted_sport)}

        for p in participants_data:
            p["place_sport"] = participant_place_sport.get(p["id"], 99)
            p["final_place"] = p["place_python"] + p["place_sport"]
            p["sport_attempts"] = sum(
                [r.attempts for r in db.query(SportResult).filter_by(participant_id=p["id"]).all()])

        final_sorted = sorted(participants_data, key=lambda x: (x["final_place"], x["place_python"]))

        teams_data = []
        for t in teams:
            current_phase = phases[int(t.current_phase_index)] if t.current_phase_index < len(phases) else None  # type: ignore
            phase_name = "Ожидание"
            time_left = 0
            if current_phase:
                phase_name = current_phase.sport_name if current_phase.type == 'sport' else f"Задача {current_phase.task_id}"
                if t.phase_started_at:
                    elapsed = (utc_now() - t.phase_started_at).total_seconds()
                    time_left = max(0, int(current_phase.duration_seconds - elapsed))

            total_time = int((utc_now() - t.started_at).total_seconds()) if t.started_at else 0

            teams_data.append({
                "id": t.id, "name": t.name,
                "score": sum(p["score"] for p in participants_data if p["team_id"] == t.id),
                "is_paused": t.is_paused, "is_active": t.is_active,
                "finished_at": t.finished_at.isoformat() if t.finished_at else None,
                "started_at": t.started_at.isoformat() if t.started_at else None,
                "scheduled_start_at": dt_to_iso_utc(t.scheduled_start_at),
                "current_phase_index": t.current_phase_index,
                "end_phase_index": t.end_phase_index,
                "phase_limit": t.phase_limit if t.phase_limit > 0 else settings.max_phases_per_team,
                "phase_name": phase_name, "phase_time_left": time_left, "total_time": total_time,
                "team_size": db.query(Participant).filter(Participant.team_id == t.id).count(),
                "team_max": t.max_size or settings.team_size,
                "max_size": t.max_size,
                "is_full": t.is_full, "force_started": t.force_started,
                "participants": [
                    {"id": p.id, "name": p.name, "email": p.email, "login_code": p.login_code}
                    for p in participants if p.team_id == t.id
                ],
            })

        current_phase_for_admin = 0
        latest_start = None
        for t in teams:
            if t.phase_started_at and t.current_phase_index < len(phases):
                if latest_start is None or t.phase_started_at > latest_start:
                    latest_start = t.phase_started_at
                    current_phase_for_admin = t.current_phase_index

        return {
            "participants": final_sorted,
            "teams": teams_data,
            "global_is_started": gs.is_started,
            "global_is_paused": gs.is_paused,
            "current_phase": current_phase_for_admin
        }


@router.post("/api/admin/timer/global")
async def toggle_global_timer(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        data = await request.json()
        gs = db.query(GlobalSettings).first()

        if "is_started" in data:
            gs.is_started = data["is_started"]

        if "is_paused" in data:
            new_paused = data["is_paused"]
            if new_paused and not gs.is_paused:
                gs.paused_at = utc_now()
            elif not new_paused and gs.is_paused and gs.paused_at:
                delta = (utc_now() - gs.paused_at).total_seconds()
                for t in db.query(Team).all():
                    if t.started_at: t.started_at += timedelta(seconds=delta)
                    if t.phase_started_at: t.phase_started_at += timedelta(seconds=delta)
                gs.paused_at = None
            gs.is_paused = new_paused

        db.commit()
        await manager.broadcast("timer_changed")
        return {"status": "ok"}


@router.post("/api/admin/team/{team_id}/timer")
async def toggle_team_timer(team_id: int, request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        data = await request.json()
        team = db.get(Team, team_id)
        if not team: raise HTTPException(404)

        if "is_paused" in data:
            new_paused = data["is_paused"]
            if new_paused and not team.is_paused:
                team.paused_at = utc_now()
            elif not new_paused and team.is_paused and team.paused_at:
                delta = (utc_now() - team.paused_at).total_seconds()
                if team.started_at: team.started_at += timedelta(seconds=delta)
                if team.phase_started_at: team.phase_started_at += timedelta(seconds=delta)
                team.paused_at = None
            team.is_paused = new_paused

        if "force_finish" in data:
            team.finished_at = utc_now()
        db.commit()
        await manager.broadcast("timer_changed")
        return {"status": "ok"}

