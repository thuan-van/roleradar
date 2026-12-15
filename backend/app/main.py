from fastapi import FastAPI

from app import __version__
from app.api import health, match, me, resumes, suggestions
from app.config import get_settings


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title=settings.app_name, version=__version__)
    app.include_router(health.router)
    app.include_router(me.router)
    app.include_router(resumes.router)
    app.include_router(match.router)
    app.include_router(suggestions.router)
    return app


app = create_app()
