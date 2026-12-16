from fastapi import APIRouter
from fastapi import Request
from fastapi.responses import Response
from sqlalchemy.orm import Session
import csv
from app.database import engine
from app.dependencies import get_current_admin
import io
from app.models import Participant, Phase, SportResult, Submission, Team

router = APIRouter()

@router.get("/api/admin/export")
async def export_csv(request: Request):
    with Session(engine) as db:
        get_current_admin(request, db)
        teams = db.query(Team).all()
        phases = db.query(Phase).order_by(Phase.order_index).all()
        participants = db.query(Participant).all()

        # 1. Считаем place_python для участников
        p_data = []
        for p in participants:
            subs = db.query(Submission).filter_by(participant_id=p.id).all()
            best_subs = {}
            for s in subs:
                if s.task_id not in best_subs or (s.score or 0) > (best_subs[s.task_id].score or 0):
                    best_subs[s.task_id] = s
            p_data.append({
                "id": p.id, "name": p.name,
                "team_name": next((t.name for t in teams if t.id == p.team_id), "—"),
                "score": sum((s.score or 0) for s in best_subs.values()),
                "best_time": min([s.time_ms or 0 for s in best_subs.values()] + [999999]),
                "best_mem": min([s.memory_mb or 0 for s in best_subs.values()] + [999999]),
                "team_id": p.team_id
            })

        sorted_py = sorted(p_data, key=lambda x: (-x["score"], x["best_time"], x["best_mem"]))
        for i, x in enumerate(sorted_py): x["place_python"] = i + 1

        # 2. Считаем place_sport для участников
        sport_phases = [p for p in phases if p.type == "sport"]
        sport_ranks_sum = {p.id: 0 for p in participants}

        for sp in sport_phases:
            results = db.query(SportResult).filter_by(phase_id=sp.id).all()
            res_dict = {r.participant_id: r.attempts for r in results if r.participant_id}

            def sport_sort_key(p):
                val = res_dict.get(p.id, None)
                if val is None: return (1, 0)
                return (0, -val if sp.sport_direction == 'more' else val)

            sorted_sp = sorted(participants, key=sport_sort_key)
            current_rank = 1
            for i, p in enumerate(sorted_sp):
                if i > 0:
                    prev_val = res_dict.get(sorted_sp[i - 1].id, None)
                    curr_val = res_dict.get(p.id, None)
                    if curr_val != prev_val or curr_val is None:
                        current_rank = i + 1
                sport_ranks_sum[p.id] += current_rank

        sorted_sport = sorted(participants, key=lambda p: sport_ranks_sum[p.id])
        participant_place_sport = {p.id: idx + 1 for idx, p in enumerate(sorted_sport)}

        for x in p_data:
            x["place_sport"] = participant_place_sport.get(x["id"], 99)
            x["final_place"] = x["place_python"] + x["place_sport"]
            x["sport_attempts"] = sum(
                [r.attempts for r in db.query(SportResult).filter_by(participant_id=x["id"]).all()])

        final_sorted = sorted(p_data, key=lambda x: (x["final_place"], x["place_python"]))

        # --- ГЕНЕРАЦИЯ CSV ---
        output = io.StringIO()
        writer = csv.writer(output, delimiter=';', lineterminator='\r\n')

        # Заголовки (Ученик вместо Команды)
        headers = [
            "Итоговое место", "Ученик", "Команда",
            "Место (Код)", "Баллы (Код)",
            "Место (Спорт)", "Всего подходов (Спорт)"
        ]
        for sp in sport_phases:
            headers.append(f"{sp.sport_name} (Подходы)")
        writer.writerow(headers)

        # Данные
        for row in final_sorted:
            line = [
                row["final_place"], row["name"], row["team_name"],
                row["place_python"], row["score"],
                row["place_sport"], row["sport_attempts"]
            ]

            # Добавляем подходы по каждой спортивной фазе
            for sp in sport_phases:
                r = db.query(SportResult).filter_by(participant_id=row["id"], phase_id=sp.id).first()
                line.append(r.attempts if r else "-")

            writer.writerow(line)

        # BOM для Excel
        body = '\ufeff' + output.getvalue()
        data = body.encode('utf-8')

        return Response(
            content=data,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": 'attachment; filename="results.csv"',
                "Content-Length": str(len(data)),
            },
        )

