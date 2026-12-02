from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select
from starlette.exceptions import HTTPException as StarletteHTTPException

from .api import negotiations, system
from .config import PROJECT_DIR, get_settings
from .db import SessionLocal, init_db, is_sqlite

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(name)s  %(message)s")
cfg = get_settings()
VERSION = "1.0.0"


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    if cfg.seed_on_empty:
        from . import seed
        from .models import Negotiation

        with SessionLocal() as db:
            empty = db.execute(select(Negotiation)).first() is None
        if empty:
            seed.run()
    yield


app = FastAPI(title="SIG-CR API", version=VERSION, lifespan=lifespan,
              description="AI contract redlining with a Semantic Integrity Guardian that verifies every redline before it reaches the contract.")
app.add_middleware(CORSMiddleware, allow_origins=cfg.cors_origins, allow_methods=["*"], allow_headers=["*"])
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.include_router(negotiations.router)
app.include_router(system.router)


@app.get("/api/health", tags=["system"])
def health():
    from .services.ledger import verify_all

    with SessionLocal() as db:
        chain = verify_all(db)
    return {"status": "ok" if chain["valid"] else "degraded", "version": VERSION, "database": "sqlite" if is_sqlite else "postgresql",
            "audit_chain": chain["valid"], "events": chain["checked"]}


class SPAStaticFiles(StaticFiles):
    """Serve index.html for client-side routes."""

    async def get_response(self, path, scope):
        try:
            resp = await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code == 404 and not path.startswith("api"):
                resp = await super().get_response("index.html", scope)
                resp.headers["Cache-Control"] = "no-cache"
                return resp
            raise
        # Vite fingerprints everything under assets/, so it can be cached for good; index.html must revalidate.
        resp.headers["Cache-Control"] = "public, max-age=31536000, immutable" if path.replace("\\", "/").startswith("assets/") else "no-cache"
        return resp


_dist = PROJECT_DIR / "web" / "dist"
if _dist.exists():
    app.mount("/", SPAStaticFiles(directory=_dist, html=True), name="web")
