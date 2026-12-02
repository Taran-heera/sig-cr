from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_prefix="SIG_", extra="ignore")

    app_name: str = "SIG-CR"
    environment: str = "development"
    tenant: str = "kestrel-legal"
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'storage' / 'sigcr.db').as_posix()}"
    # Bronze layer: original files, byte for byte, addressed by SHA-256
    bronze_dir: Path = BACKEND_DIR / "storage" / "bronze"
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    seed_on_empty: bool = True

    # Claude (optional). Credentials come from ANTHROPIC_API_KEY or an `ant auth login` profile.
    llm_enabled: bool = False
    llm_model: str = "claude-opus-5-5"


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.bronze_dir.mkdir(parents=True, exist_ok=True)
    return s


# Runtime-editable operating parameters (copies live in the settings table)
DEFAULT_OPS = {
    "confidence_threshold": 0.85,
    "block_out_of_scope": True,
    "ocr_threshold": 0.9,
    "regen_drift_p": 0.04,
    "context_budget": 900,
    "llm_enabled": False,
    "llm_classifier": True,
    "llm_leak_check": True,
}
