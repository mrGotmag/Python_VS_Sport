import json
import re
import shutil

from sqlalchemy.orm import Session

from app.database import engine
from app.models import Phase, Submission, Task
from app.paths import TASKS_DIR

def sync_tasks_from_disk():
    with Session(engine) as db:
        if not TASKS_DIR.exists():
            print(f"[WARN] Папка {TASKS_DIR} не существует!")
            return

        valid_ids = [int(f.name) for f in TASKS_DIR.iterdir() if f.is_dir() and f.name.isdigit()]
        valid_ids.sort()
        # print(f"[SYNC] Найдено папок с задачами: {len(valid_ids)}")

        # 1. Обновляем задачи в БД
        for et in db.query(Task).all():
            if et.id not in valid_ids:
                db.query(Submission).filter_by(task_id=et.id).delete() # <--- ДОБАВИТЬ
                db.delete(et)
        db.commit()

        for tid in valid_ids:
            f = TASKS_DIR / str(tid) / "task.txt"
            if not f.exists(): continue
            raw = f.read_text(encoding="utf-8").strip()
            title = re.sub(r'^Задача\s*\d+[-.:]?\s*', '', raw.split('\n')[0], flags=re.IGNORECASE).strip()

            tests = TASKS_DIR / str(tid) / "tests.json"
            pts = 10
            if tests.exists():
                try:
                    pts = sum(
                        t.get("points", 0) for t in json.loads(tests.read_text(encoding="utf-8")).get("tests", []))
                except:
                    pass

            et = db.query(Task).filter(Task.id == tid).first()
            if not et:
                db.add(Task(id=tid, order_index=tid, title=title, statement="", points_max=pts))
            else:
                et.title, et.points_max = title, pts
        db.commit()

        # 2. АВТОМАТИЧЕСКАЯ СБОРКА ФАЗ
        current_phases = db.query(Phase).order_by(Phase.order_index).all()

        # Генерируем фазы ТОЛЬКО если список фаз полностью пуст (первый запуск)
        if len(current_phases) == 0 and valid_ids:
            print(f"[SYNC] Первичная генерация фаз для {len(valid_ids)} задач...")

            for idx, tid in enumerate(valid_ids):
                # Добавляем фазу с задачей
                db.add(Phase(
                    order_index=len(db.query(Phase).all()),
                    type="task",
                    task_id=tid,
                    duration_seconds=1800  # 30 мин по умолчанию
                ))
                db.commit()

                # Если это не последняя задача, добавляем фазу со спортом
                if idx < len(valid_ids) - 1:
                    db.add(Phase(
                        order_index=len(db.query(Phase).all()),
                        type="sport",
                        sport_name=f"Спорт {tid}",
                        duration_seconds=600  # 10 мин по умолчанию
                    ))
                    db.commit()

            print(f"[SYNC] Автоматически создано {len(db.query(Phase).all())} фаз.")


def cleanup_temp_folders():
    if not TASKS_DIR.exists(): return
    count = 0
    for task_dir in TASKS_DIR.iterdir():
        if task_dir.is_dir() and (task_dir / "temp").exists():
            try:
                shutil.rmtree(task_dir / "temp")
                count += 1
            except Exception as e:
                print(f"[WARN] Не удалось очистить {task_dir}/temp: {e}")
    if count > 0:
        print(f"[CLEANUP] Очищено {count} временных папок от старых проверок.")

