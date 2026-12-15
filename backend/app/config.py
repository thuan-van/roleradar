from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_PSYCOPG_SCHEME = "postgresql+psycopg://"
_PLAIN_SCHEMES = ("postgresql://", "postgres://")


class Settings(BaseSettings):
    """Runtime configuration, read from environment variables / backend/.env."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "RoleRadar Backend"
    environment: str = "development"
    database_url: str | None = None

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


@lru_cache
def get_settings() -> Settings:
    return Settings()
