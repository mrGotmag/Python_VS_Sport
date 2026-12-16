from fastapi import APIRouter
from fastapi import Request
from sqlalchemy.orm import Session
from app.database import engine
from app.dependencies import get_current_participant
from app.dependencies import get_current_team
from app.models import Participant, Phase, SportResult, Submission, Team

router = APIRouter()

@router.get("/api/team/leaderboard")
async def get_leaderboard(request: Request):
    with Session(engine) as db:
        get_current_team(request, db)
        participant_current = get_current_participant(request, db)
        participants = db.query(Participant).all()
        teams = {t.id: t.name for t in db.query(Team).all()}
        phases = db.query(Phase).order_by(Phase.order_index).all()
        sport_phases = [p for p in phases if p.type == "sport"]

        # ---------- 1. Кодовая часть ----------
        p_data = []
        for p in participants:
            subs = db.query(Submission).filter_by(participant_id=p.id).all()
            best_scores = {}
            for s in subs:
                cur = best_scores.get(s.task_id)
                if cur is None or (s.score or 0) > (cur.score or 0):
                    best_scores[s.task_id] = s
            code_score = sum((s.score or 0) for s in best_scores.values())
            p_data.append({
                "id": p.id, "name": p.name,
                "team_name": teams.get(p.team_id, "—"),
                "code_score": code_score,
            })

        sorted_py = sorted(p_data, key=lambda x: -x["code_score"])
        cur_place = 1
        for i, r in enumerate(sorted_py):
            if i > 0 and sorted_py[i - 1]["code_score"] != r["code_score"]:
                cur_place = i + 1
            r["place_python"] = cur_place

        # ---------- 2. Спорт (как в admin_stats) ----------
        sport_ranks_sum = {p.id: 0 for p in participants}
        sport_attempts = {p.id: 0 for p in participants}

        for sp in sport_phases:
            results = db.query(SportResult).filter_by(phase_id=sp.id).all()
            res_dict = {r.participant_id: r.attempts for r in results if r.participant_id}
            for pid, att in res_dict.items():
                if pid in sport_attempts:
                    sport_attempts[pid] += att

            def sport_sort_key(p, _res=res_dict, _dir=sp.sport_direction):
                val = _res.get(p.id, None)
                if val is None:
                    return (1, 0)
                return (0, -val if _dir == "more" else val)

            sorted_sp = sorted(participants, key=sport_sort_key)
            current_rank = 1
            for i, p in enumerate(sorted_sp):
                if i > 0:
                    prev_val = res_dict.get(sorted_sp[i - 1].id, None)
                    curr_val = res_dict.get(p.id, None)
                    if curr_val != prev_val:
                        current_rank = i + 1
                sport_ranks_sum[p.id] += current_rank

        sorted_sport = sorted(participants, key=lambda p: sport_ranks_sum[p.id])
        place_sport = {p.id: idx + 1 for idx, p in enumerate(sorted_sport)}

        # ---------- 3. Итог ----------
        for r in p_data:
            r["place_sport"] = place_sport.get(r["id"], 99)
            r["sport_attempts"] = sport_attempts.get(r["id"], 0)
            r["final_place"] = r["place_python"] + r["place_sport"]
            r["total_score"] = r["code_score"]  # совместимость
            r["is_me"] = r["id"] == participant_current.id if participant_current else False

        p_data.sort(key=lambda x: (x["final_place"], x["place_python"]))
        cur_place = 1
        for i, r in enumerate(p_data):
            if i > 0 and p_data[i - 1]["final_place"] != r["final_place"]:
                cur_place = i + 1
            r["place"] = cur_place

        my_place = next((r["place"] for r in p_data if r["is_me"]), None)
        return {"teams": p_data, "my_place": my_place, "sport_phases_count": len(sport_phases)}

