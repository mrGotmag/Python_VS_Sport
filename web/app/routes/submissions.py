from fastapi import APIRouter
from fastapi import HTTPException
from app.paths import ORCESTRATOR_DIR
from fastapi import Request
from sqlalchemy.orm import Session
from app.paths import TASKS_DIR
from app.locks import check_lock
from app.database import engine
from app.dependencies import get_current_participant
from app.dependencies import get_current_team
import json
from app.realtime import manager
import re
import shutil
import subprocess
import sys
from app.clock import utc_now
from app.models import GlobalSettings, Phase, Submission, Task

router = APIRouter()

@router.post("/api/team/submissions")
async def submit_code(request: Request):
    with Session(engine) as db:
        team = get_current_team(request, db)
        participant = get_current_participant(request, db)
        gs = db.query(GlobalSettings).first()
        phases = db.query(Phase).order_by(Phase.order_index).all()

        if team.started_at is None:
            raise HTTPException(403, "Ваша команда еще не стартовала (ожидание полной посадки).")

        if not gs.is_started or gs.is_paused or team.is_paused or team.finished_at:
            raise HTTPException(403, "Соревнование остановлено.")

        # Индекс фазы берём у КОМАНДЫ, а не у глобальных настроек
        if team.current_phase_index >= len(phases):
            raise HTTPException(403, "Соревнование завершено.")

        current_phase = phases[int(team.current_phase_index)]  # type: ignore

        if current_phase.type == "sport":
            raise HTTPException(403, "Сейчас перерыв на спортивное задание.")

        data = await request.json()
        tid, code = data.get("task_id"), data.get("code", "")

        # Разрешаем посылку для текущей задачи и для предыдущей (grace 30 сек)
        allowed_task_ids = set()
        if current_phase.type == "task" and current_phase.task_id:
            allowed_task_ids.add(current_phase.task_id)

        if team.current_phase_index > 0 and team.phase_started_at:
            prev_phase = phases[team.current_phase_index - 1]
            if prev_phase.type == "task" and prev_phase.task_id:
                elapsed_in_new_phase = (utc_now() - team.phase_started_at).total_seconds()
                if elapsed_in_new_phase < 30:
                    allowed_task_ids.add(prev_phase.task_id)

        if tid not in allowed_task_ids:
            if current_phase.type == "sport":
                raise HTTPException(403, "Сейчас перерыв на спортивное задание.")
            raise HTTPException(403, "Вы можете решать только текущую активную задачу.")

        task_db = db.get(Task, tid)
        if not task_db: raise HTTPException(404, "Задача не найдена")

        tf = TASKS_DIR / str(tid)
        temp = tf / "temp" / f"team_{team.id}"
        if temp.exists(): shutil.rmtree(temp)
        temp.mkdir(parents=True)
        if (tf / "tests.json").exists(): shutil.copy(tf / "tests.json", temp / "tests.json")
        (temp / "solution.py").write_text(code, encoding="utf-8")

        # Загружаем тесты, чтобы посчитать время
        tests_count = 10
        if (tf / "tests.json").exists():
            try:
                import json
                t_data = json.loads((tf / "tests.json").read_text(encoding="utf-8"))
                tests_count = len(t_data.get("tests", []))
            except:
                pass

        orig, backup = tf / "solution.py", tf / "solution_backup.py"

        # БЛОКИРОВКА: не даем двум ученикам проверяться одновременно
        with check_lock:
            try:
                if orig.exists(): shutil.move(orig, backup)
                shutil.copy(temp / "solution.py", orig)

                # Динамический таймаут: 10 сек + 3 сек на каждый тест
                dynamic_timeout = 10 + (tests_count * 3)
                res = subprocess.run([sys.executable, "main.py", "tasks", "--only", str(tid)], cwd=str(ORCESTRATOR_DIR),
                                     capture_output=True, text=True, timeout=dynamic_timeout)
                raw_log = res.stdout + "\n" + res.stderr
            except Exception as e:
                raw_log = str(e)
            finally:
                if backup.exists():
                    shutil.move(backup, orig)
                elif orig.exists():
                    orig.unlink()
                if temp.exists(): shutil.rmtree(temp)

        score = 0
        time_ms = 0.0
        memory_mb = 0.0
        status = "WA"
        details = ""

        # 1. Парсим общий балл
        # 1. Парсим общий балл
        match = re.search(r"(?:Результат|итог):\s*(\d+)/(\d+)", raw_log, re.IGNORECASE)
        if match:
            score = int(match.group(1))
            max_score = int(match.group(2))
            if score == max_score and max_score > 0:
                status = "OK"
        elif "Нет файла solution.py" in raw_log:
            status = "CE"
            details = "Ошибка: Файл с решением не найден."
        elif "Некорректный JSON" in raw_log or "список 'tests' пуст" in raw_log:
            status = "RE"
            details = "Внутренняя ошибка: Тесты к задаче повреждены или отсутствуют."

        # 2. Если не ОК, выясняем причину
        if status != "OK":
            # Ищем первую ошибку в логе
            fail_lines = re.findall(r"\[FAIL] #(\d+):\s*(.*)", raw_log)
            if fail_lines:
                test_id, err_msg = fail_lines[0]

                if "wrong output" in err_msg:
                    status = "WA"
                    details = f"Неверный ответ на тесте #{test_id}."
                elif "TIMEOUT" in err_msg or "Time Limit" in err_msg:
                    status = "TL"
                    details = f"Превышено время выполнения на тесте #{test_id}."
                elif "MEMORY_LIMIT" in err_msg:
                    status = "TL"  # Обычно превышение памяти считают как TL или ML
                    details = f"Превышена память на тесте #{test_id}."
                elif "SyntaxError" in err_msg or "IndentationError" in err_msg:
                    status = "CE"
                    details = f"Ошибка компиляции:\n{err_msg}"
                else:
                    # Сюда попадут ВСЕ остальные ошибки (NameError, KeyError, ZeroDivision, кастомные исключения и т.д.)
                    status = "RE"
                    details = f"Ошибка на тесте #{test_id}:\n{err_msg}"
            else:
                # Если лог необычный (например, упал сам сервер)
                status = "RE"
                details = "Внутренняя ошибка сервера проверки."

        # 3. Парсим время и память
        times = re.findall(r"time=([\d.]+)ms", raw_log)
        mems = re.findall(r"mem=([\d.]+)MB", raw_log)
        if times: time_ms = max(float(t) for t in times)
        if mems: memory_mb = max(float(m) for m in mems)

        # --- РАСЧЕТ ВРЕМЕНИ В ИГРЕ (добавьте эту строку) ---
        time_spent = int((utc_now() - team.started_at).total_seconds()) if team.started_at else 0

        old_subs = db.query(Submission).filter_by(participant_id=participant.id, task_id=tid).all()
        for old_sub in old_subs:
            if old_sub.score is None or old_sub.score <= score:
                db.delete(old_sub)

        db.add(Submission(
            team_id=team.id,
            participant_id=participant.id,
            task_id=tid,
            code=code,
            score=score,
            time_ms=time_ms,
            memory_mb=memory_mb,
            time_spent=time_spent,
            status=status
        ))
        db.commit()
        await manager.broadcast("update_rating")
        # Возвращаем только безопасную информацию, без сырых логов
        return {"status": "ok", "verdict": status, "score": score, "details": details, "max_points": task_db.points_max}

