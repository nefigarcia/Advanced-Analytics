import os
import sys
from pathlib import Path

os.environ["COMPUTE_API_KEY"] = "test-key"
os.environ.pop("COMPUTE_AUTH_DISABLED", None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
