from fastapi import FastAPI
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app import __version__
from app.api import boards, health, match, me, resumes, suggestions
from app.config import get_settings


def create_app() -> FastAPI:
    settings = get_settings()
    # The API describes itself only during development.
    hidden = {"docs_url": None, "redoc_url": None, "openapi_url": None}
    app = FastAPI(
        title=settings.app_name,
        version=__version__,
        **(hidden if settings.is_production else {}),
    )
    # There is deliberately no CORS middleware. Only the Next.js server calls this service, never
    # a browser, so without it browsers refuse to let any other site read a reply.
    #
    # A large board is several megabytes of JSON, and Render's free plan includes 5 GB of outbound
    # traffic a month. A low level, because it also has very little CPU.
    app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=4)
    if settings.trusted_hosts:
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.trusted_hosts)
    app.include_router(health.router)
    app.include_router(me.router)
    app.include_router(resumes.router)
    app.include_router(match.router)
    app.include_router(suggestions.router)
    app.include_router(boards.router)
    return app


app = create_app()
