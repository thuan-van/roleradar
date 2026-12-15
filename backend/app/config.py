from functools import lru_cache
from urllib.parse import urlsplit

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_PSYCOPG_SCHEME = "postgresql+psycopg://"
_PLAIN_SCHEMES = ("postgresql://", "postgres://")
MIN_JWT_SECRET_LENGTH = 32
DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-6"


class Settings(BaseSettings):
    """Runtime configuration, read from environment variables / backend/.env."""

    # hide_input_in_errors: a bad DATABASE_URL or secret must not be echoed into startup logs.
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", hide_input_in_errors=True)

    app_name: str = "RoleRadar Backend"
    environment: str = "development"
    database_url: str | None = None
    # Shared with Next.js, which signs a short-lived token per request (see app/security.py).
    internal_jwt_secret: SecretStr | None = None
    # Without a key, resume suggestions are turned off and everything else works.
    anthropic_api_key: SecretStr | None = None
    anthropic_model: str = DEFAULT_ANTHROPIC_MODEL
    # Only for tests, which point it at a fake server.
    anthropic_base_url: str | None = None
    # Only for tests. Replaces the Greenhouse and Lever hosts, and may only point at this machine.
    job_boards_base_url: str | None = None

    @field_validator("database_url", mode="before")
    @classmethod
    def normalize_database_url(cls, value: object) -> object:
        """Accept the plain postgresql:// URL the frontend uses; select the psycopg 3 driver."""
        if not isinstance(value, str):
            return value
        value = value.strip()
        if not value:
            return None
        for scheme in _PLAIN_SCHEMES:
            if value.startswith(scheme):
                return _PSYCOPG_SCHEME + value[len(scheme) :]
        return value

    @field_validator("internal_jwt_secret")
    @classmethod
    def check_internal_jwt_secret(cls, value: SecretStr | None) -> SecretStr | None:
        """Treat blank as unset; refuse to start with a secret weak enough to brute-force."""
        if value is None or not value.get_secret_value():
            return None
        if len(value.get_secret_value()) < MIN_JWT_SECRET_LENGTH:
            raise ValueError(f"must be at least {MIN_JWT_SECRET_LENGTH} characters")
        return value

    @field_validator(
        "anthropic_api_key", "anthropic_base_url", "job_boards_base_url", mode="before"
    )
    @classmethod
    def blank_is_unset(cls, value: object) -> object:
        return None if isinstance(value, str) and not value.strip() else value

    @field_validator("job_boards_base_url")
    @classmethod
    def only_this_machine(cls, value: str | None) -> str | None:
        if value is None:
            return None
        parts = urlsplit(value)
        if parts.scheme != "http" or parts.hostname != "localhost" or parts.username:
            raise ValueError("must be an http://localhost URL")
        return value.rstrip("/")

    @field_validator("anthropic_model", mode="before")
    @classmethod
    def blank_is_default(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return DEFAULT_ANTHROPIC_MODEL
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
