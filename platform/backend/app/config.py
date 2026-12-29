"""Settings. Loads .env.master (repo root or /app) first, then real environment variables win."""
from __future__ import annotations

import os
from pathlib import Path


def _load_env_master() -> None:
    here = Path(__file__).resolve()
    # ENV_MASTER_PATH, then .env.master in the working directory or any parent of this file (repo root locally, /app in Docker).
    for cand in (os.getenv("ENV_MASTER_PATH"), ".env.master", *(str(p / ".env.master") for p in here.parents)):
        if cand and Path(cand).is_file():
            for raw in Path(cand).read_text().splitlines():
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
            return


_load_env_master()


class Settings:
    database_url: str = os.getenv("DATABASE_URL", "sqlite:////data/proclaim.db" if Path("/data").is_dir() else "sqlite:///./proclaim.db")
    clerk_publishable_key: str = os.getenv("CLERK_PUBLISHABLE_KEY", "")
    clerk_jwt_key: str = os.getenv("CLERK_JWT_KEY", "")
    clerk_authorized_parties: list[str] = [x.strip() for x in os.getenv("CLERK_AUTHORIZED_PARTIES", "").split(",") if x.strip()]
    access_token: str = os.getenv("APP_ACCESS_TOKEN", "")
    max_upload_mb: int = int(os.getenv("MAX_UPLOAD_MB", "25"))
    static_dir: str = os.getenv("STATIC_DIR", str(Path(__file__).resolve().parent.parent.parent / "frontend" / "out"))
    stripe_secret_key: str = os.getenv("STRIPE_SECRET_KEY", "")
    stripe_webhook_secret: str = os.getenv("STRIPE_WEBHOOK_SECRET", "")
    public_base_url: str = os.getenv("PUBLIC_BASE_URL", "").rstrip("/")
    cors_origins: list[str] = [x.strip() for x in os.getenv("CORS_ORIGINS", "").split(",") if x.strip()]


settings = Settings()
if settings.database_url.startswith("postgres://"):
    settings.database_url = "postgresql+psycopg://" + settings.database_url[len("postgres://"):]
elif settings.database_url.startswith("postgresql://"):
    settings.database_url = "postgresql+psycopg://" + settings.database_url[len("postgresql://"):]
