from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
ORCESTRATOR_DIR = PROJECT_ROOT / "orcestrator"
_orchestrator_path = str(ORCESTRATOR_DIR)
if _orchestrator_path not in sys.path:
    sys.path.insert(0, _orchestrator_path)

from config import settings as orchestrator_settings

TASKS_DIR = orchestrator_settings.tasks_dir
