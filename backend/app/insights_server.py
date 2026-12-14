"""The operator's insights dashboard (docs/INSIGHTS.md).

    python -m app.insights_server      # listens on :8200 inside its container

Never public. scripts/insights.sh runs it as a one-off container whose port is
published on the droplet's loopback address only; you reach it through an SSH
tunnel, so your SSH key is the login. There is no admin password to steal, no
/admin URL to find, and nothing running when you are not looking at it.

One HTML page, its own stylesheet and script (no third-party code, CSP
`script-src 'self'`), and one JSON endpoint. The JSON is read inside a READ
ONLY transaction (services/insights.py). Only requests addressed to localhost
are answered, so a web page open in your browser cannot reach this by DNS
rebinding (pointing its own hostname at 127.0.0.1).
"""

import logging
import os
from dataclasses import asdict
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.encoders import jsonable_encoder
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .core.config import get_settings
from .core.db import SessionLocal
from .services.insights import RANGES, HostFacts, collect

logger = logging.getLogger("solusvires.insights")

PORT = 8200
DEFAULT_BREVO_DAILY_CAP = 300  # Brevo free tier (SCALE.md §2.1)
STATIC_DIR = Path(__file__).parent / "insights_static"
# Served by exact name only: no path from the request ever reaches the filesystem.
ASSETS = {
    "dashboard.css": "text/css; charset=utf-8",
    "dashboard.js": "text/javascript; charset=utf-8",
}

SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
    "img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}


def _float_env(name: str) -> float | None:
    try:
        return float(os.environ[name])
    except (KeyError, ValueError):
        return None


def host_facts_from_env() -> HostFacts:
    return HostFacts(
        disk_used_percent=_float_env("INSIGHTS_DISK_USED_PERCENT"),
        newest_backup_age_hours=_float_env("INSIGHTS_BACKUP_AGE_HOURS"),
        containers=os.getenv("INSIGHTS_CONTAINERS") or None,
    )


def _containers(summary: str | None) -> list[dict[str, str]]:
    """'api healthy, web running' -> [{"name": "api", "state": "healthy"}, ...]."""
    out = []
    for part in (summary or "").split(","):
        name, _, state = part.strip().partition(" ")
        if name:
            out.append({"name": name, "state": state or "unknown"})
    return out


def create_app() -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.update(SECURITY_HEADERS)
        return response

    @app.get("/")
    def page() -> Response:
        return Response((STATIC_DIR / "dashboard.html").read_bytes(), media_type="text/html; charset=utf-8")

    @app.get("/static/{name}")
    def asset(name: str) -> Response:
        if name not in ASSETS:
            raise HTTPException(status_code=404)
        return Response((STATIC_DIR / name).read_bytes(), media_type=ASSETS[name])

    @app.get("/api/summary")
    def summary(days: int = Query(30)) -> dict:
        if days not in RANGES:
            raise HTTPException(status_code=400, detail=f"days must be one of {list(RANGES)}")
        cap = int(_float_env("BREVO_DAILY_CAP") or DEFAULT_BREVO_DAILY_CAP)
        with SessionLocal() as db:
            insights = collect(db, get_settings(), host=host_facts_from_env(), brevo_daily_cap=cap, range_days=days)
            db.rollback()
        data = asdict(insights)
        data["host"]["containers"] = _containers(insights.host.containers)
        return jsonable_encoder(data)

    return app


app = create_app()


def main() -> None:
    import uvicorn

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    uvicorn.run(app, host=os.getenv("INSIGHTS_BIND", "0.0.0.0"), port=PORT, access_log=False)


if __name__ == "__main__":
    main()
