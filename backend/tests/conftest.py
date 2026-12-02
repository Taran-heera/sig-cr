import os
import sys
import tempfile
from pathlib import Path

# isolated database and bronze store for the test session, set before the app is imported
_tmp = Path(tempfile.mkdtemp(prefix="sigcr-test-"))
os.environ["SIG_DATABASE_URL"] = f"sqlite:///{(_tmp / 'test.db').as_posix()}"
os.environ["SIG_BRONZE_DIR"] = str(_tmp / "bronze")
os.environ["SIG_SEED_ON_EMPTY"] = "true"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
