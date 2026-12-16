from fastapi import APIRouter
from fastapi import HTTPException
from fastapi import Request
from sqlalchemy.orm import Session
from app.paths import TASKS_DIR
from app.database import engine
from app.dependencies import get_current_participant
from app.dependencies import get_current_team
import markdown
import re
from sqlalchemy import select
from app.config import settings
from app.clock import utc_now
from app.models import GlobalSettings, Participant, Phase, Submission, Task

router = APIRouter()

@router.get("/api/team/me")
async def get_me(request: Request):
    with Session(engine) as db:
        team = get_current_team(request, db)
        participant = get_current_participant(request, db)
        gs = db.query(GlobalSettings).first()
        phases = db.query(Phase).order_by(Phase.order_index).all()

        # Если команда зашла впервые, запускаем её личный таймер
        if team.started_at is None and gs.is_started:
            # 1) Если задан запланированный старт и время пришло — стартуем
            if team.scheduled_start_at and utc_now() >= team.scheduled_start_at:
                team.started_at = utc_now()
                team.phase_started_at = utc_now()
                team.scheduled_start_at = None
                team.phase_limit = team.current_phase_index + settings.max_phases_per_team
                db.commit()

            # 2) Если запланирован старт в будущем — показываем countdown
            elif team.scheduled_start_at:
                wait_secs = max(0, int((team.scheduled_start_at - utc_now()).total_seconds()))
                return {
                    "participant_id": participant.id if participant else None,
                    "team_id": team.id,
                    "team": {
                        "name": team.name,
                        "is_paused": False,
                        "participant_name": participant.name if participant else team.name,
                        "finished_at": None,
                        "finished_by_phases": False,
                        "total_time_seconds": 0,
                        "waiting_for_team": True,
                        "waiting_reason": "scheduled",
                        "scheduled_in_seconds": wait_secs,
                        "team_size": db.query(Participant).filter(Participant.team_id == team.id).count(),
                        "team_max": team.max_size or settings.team_size,
                    },
                    "global": {"is_started": gs.is_started, "is_paused": gs.is_paused,
                               "current_phase_index": 0, "total_phases": len(phases),
                               "phase_type": "none", "phase_task_id": None,
                               "phase_sport_name": None, "phase_time_left": 0, "is_break": False},
                    "contest": {"remaining_seconds": 0},
                    "tasks": []
                }

            # 3) Если не набралось нужное количество и нет force_started — ждём команду
            elif not team.is_full and not team.force_started:
                return {
                    "participant_id": participant.id if participant else None,
                    "team_id": team.id,
                    "team": {
                        "name": team.name,
                        "participant_name": participant.name if participant else team.name,
                        "is_paused": False,
                        "finished_at": None,
                        "finished_by_phases": False,
                        "total_time_seconds": 0,
                        "waiting_for_team": True,
                        "waiting_reason": "filling",
                        "team_size": db.query(Participant).filter(Participant.team_id == team.id).count(),
                        "team_max": team.max_size or settings.team_size,
                    },
                    "global": {"is_started": gs.is_started, "is_paused": gs.is_paused,
                               "current_phase_index": 0, "total_phases": len(phases),
                               "phase_type": "none", "phase_task_id": None,
                               "phase_sport_name": None, "phase_time_left": 0, "is_break": False},
                    "contest": {"remaining_seconds": 0},
                    "tasks": []
                }

            # 4) Обычный старт
            else:
                team.started_at = utc_now()
                team.phase_started_at = utc_now()
                db.commit()

        current_phase = None
        time_left = 0
        is_break = False

        # Признак, что команда прошла все фазы (последняя + время вышло)
        is_finished_by_phases = False

        if gs.is_started and phases:
            # Проверяем, не вышло ли время текущей фазы у команды
            if team.current_phase_index < len(phases):
                current_phase = phases[int(team.current_phase_index)]  # type: ignore

                if team.phase_started_at:
                    elapsed = (utc_now() - team.phase_started_at).total_seconds()
                    time_left = max(0, int(current_phase.duration_seconds - elapsed))

                    # Если время вышло, переключаем на следующую фазу
                    if time_left == 0:
                        # Определяем лимит: если у команды есть свой лимит (админ менял), берем его. Иначе - глобальный.
                        current_limit = team.phase_limit if team.phase_limit > 0 else settings.max_phases_per_team
                        end_limit = team.end_phase_index + 1 if team.end_phase_index is not None else len(phases)
                        effective_limit = min(current_limit, end_limit)

                        if team.current_phase_index < len(phases) - 1 and (
                                team.current_phase_index + 1) < current_limit:
                            team.current_phase_index += 1
                            team.phase_started_at = utc_now()
                            db.commit()
                            # Перечитываем данные для новой фазы
                            current_phase = phases[int(team.current_phase_index)]  # type: ignore
                            time_left = current_phase.duration_seconds
                        else:
                            # Достигли лимита фаз ИЛИ это была последняя фаза — команда завершила
                            if team.finished_at is None:
                                team.finished_at = utc_now()
                                db.commit()
                            is_finished_by_phases = True

                is_break = current_phase.type == "sport"

        # Считаем общее время в олимпиаде
        total_time = 0
        if team.started_at:
            total_time = int((utc_now() - team.started_at).total_seconds())

        tasks = db.execute(select(Task).where(Task.is_active == True).order_by(Task.order_index)).scalars().all()
        tasks_out = []
        participant = get_current_participant(request, db)
        for t in tasks:
            # Ищем лучшую посылку КОНКРЕТНОГО УЧАСТНИКА
            best_sub = None
            if participant:
                best_sub = db.query(Submission).filter_by(
                    participant_id=participant.id, task_id=t.id
                ).order_by(Submission.score.desc()).first()

            tasks_out.append({
                "id": t.id, "title": t.title, "order_index": t.order_index, "max_points": t.points_max,
                "current_score": best_sub.score if best_sub else 0,
                "time_spent": best_sub.time_spent if best_sub else 0
            })

        return {
            "participant_id": participant.id if participant else None,
            "team_id": team.id,
            "team": {
                "name": team.name,
                "participant_name": participant.name if participant else team.name,
                "is_paused": team.is_paused,
                "finished_at": team.finished_at.isoformat() if team.finished_at else None,
                "finished_by_phases": is_finished_by_phases,
                "total_time_seconds": total_time,
            },
            "global": {
                "is_started": gs.is_started,
                "is_paused": gs.is_paused,
                "current_phase_index": team.current_phase_index,
                "total_phases": len(phases),
                "phase_type": current_phase.type if current_phase else "none",
                "phase_task_id": current_phase.task_id if current_phase else None,
                "phase_sport_name": current_phase.sport_name if current_phase else None,
                "phase_time_left": time_left,
                "is_break": is_break
            },
            "contest": {"remaining_seconds": 0},
            "tasks": tasks_out
        }


@router.get("/api/team/tasks/{task_id}")
async def get_task_detail(task_id: int, request: Request):
    with Session(engine) as db:
        team = get_current_team(request, db)
        phases = db.query(Phase).order_by(Phase.order_index).all()

        # Проверка: это текущая задача?
        current_phase = phases[int(team.current_phase_index)] if int(team.current_phase_index) < len(phases) else None
        if not current_phase or current_phase.type != "task" or current_phase.task_id != task_id:
            raise HTTPException(403, "Вы можете просматривать только текущую задачу.")

        task = db.get(Task, task_id)
        if not task: raise HTTPException(404, "Задача не найдена")

        task_file = TASKS_DIR / str(task_id) / "task.txt"
        if not task_file.exists(): raise HTTPException(404, "Файл условия не найден")

        raw_text = task_file.read_text(encoding="utf-8")

        lines = raw_text.strip().split('\n')
        if lines: lines[0] = f"# {lines[0]}"
        text = '\n'.join(lines)

        # 1. Базовые заголовки
        text = text.replace("Условие:", "**Условие:**")
        text = text.replace("Формат входных данных", "### Формат входных данных")
        text = text.replace("Формат выходных данных", "### Формат выходных данных")
        text = text.replace("Ограничение по времени:", "> **Ограничение по времени:**")

        # 2. Умная обработка примеров
        html_after = ""
        html_before = ""

        if "Примеры" in text:
            parts = text.split("Примеры")
            before_text = parts[0] + "### Примеры\n\n"
            after = parts[1].strip()

            html_before = markdown.markdown(before_text, extensions=['nl2br', 'tables'])

            if "|" in after:
                html_after = markdown.markdown(after, extensions=['tables'])
            else:
                delimiter_in = "Входные данные" if "Входные данные" in after else "Ввод"
                delimiter_out = "Выходные данные" if "Выходные данные" in after else "Вывод"

                blocks = re.split(rf'{delimiter_in}\s*', after)

                if len(blocks) > 1:
                    for i, block in enumerate(blocks[1:]):
                        subparts = block.split(delimiter_out)
                        if len(subparts) == 2:
                            in_data = subparts[0].strip()
                            out_data = subparts[1].strip()

                            if not in_data and not out_data:
                                continue

                            html_after += f"""
                            <div class="mb-6 last:mb-0">
                                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <div class="text-cyan text-xs font-bold mb-1">{delimiter_in}:</div>
                                        <pre class="bg-[#0b0f19] p-3 rounded-lg border border-line/50 text-sm text-slate-300 font-mono overflow-x-auto whitespace-pre">{in_data}</pre>
                                    </div>
                                    <div>
                                        <div class="text-magenta text-xs font-bold mb-1">{delimiter_out}:</div>
                                        <pre class="bg-[#0b0f19] p-3 rounded-lg border border-line/50 text-sm text-slate-300 font-mono overflow-x-auto whitespace-pre">{out_data}</pre>
                                    </div>
                                </div>
                            </div>
                            """
                else:
                    after_fmt = after.replace('\n', '<br>')
                    html_after = f"<div class='font-mono text-sm text-slate-300 leading-loose'>{after_fmt}</div>"

            examples_box = f"""
            <div class="bg-[#0a0e14] border border-line rounded-xl overflow-hidden mt-4 shadow-lg">
                <div class="bg-panel border-b border-line px-4 py-2 flex items-center gap-2">
                    <div class="w-2.5 h-2.5 rounded-full bg-[#ff5f56]"></div>
                    <div class="w-2.5 h-2.5 rounded-full bg-[#ffbd2e]"></div>
                    <div class="w-2.5 h-2.5 rounded-full bg-[#27c93f]"></div>
                    <div class="text-[10px] text-slate-500 font-mono ml-2 uppercase tracking-widest">test_cases</div>
                </div>
                <div class="p-4 md:p-6 overflow-x-auto">
                    {html_after}
                </div>
            </div>
            """
            html_statement = html_before + examples_box
        else:
            html_statement = markdown.markdown(text, extensions=['nl2br', 'tables'])

        return {"id": task_id, "title": task.title, "statement": html_statement, "max_points": task.points_max}


@router.post("/api/team/run")
async def run_virtual(request: Request):
    with Session(engine) as db:
        team = get_current_team(request, db)
        gs = db.query(GlobalSettings).first()
        if gs.is_paused or team.is_paused or team.finished_at:
            raise HTTPException(403, "Таймер остановлен или время вышло.")

        data = await request.json()
        code = data.get("code", "")
        test_input = data.get("input", "")

        # Используем безопасный раннер из оркестратора
        from batch_runner import run_batch

        try:
            # Передаём фиктивный тест, так как run_batch ожидает список тестов
            results = run_batch(
                code,
                [{"id": 1, "input": test_input}],
                timeout_per_test=3.0,
                memory_mb=256,
                isolated=False  # На Windows isolated=True откатывается на seq, на Linux можно True
            )
            r = results[0]

            # Если код выполнился успешно (даже с ошибкой в решении, но без ошибок безопасности)
            if r["rc"] == 0:
                return {"status": "ok", "output": r["out"], "error": ""}
            elif "SecurityError" in r["err"]:
                return {"status": "error", "error": "Запрещено правилами олимпиады:\n" + r["err"]}
            else:
                # Обычная ошибка выполнения кода (например, деление на ноль)
                return {"status": "ok", "output": r["out"], "error": r["err"]}

        except Exception as e:
            return {"status": "error", "error": str(e)}

