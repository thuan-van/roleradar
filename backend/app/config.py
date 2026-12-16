from functools import lru_cache
from typing import Literal, Self
from urllib.parse import urlsplit

from pydantic import SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import make_url
from sqlalchemy.exc import ArgumentError

_PSYCOPG_SCHEME = "postgresql+psycopg://"
_PLAIN_SCHEMES = ("postgresql://", "postgres://")
MIN_JWT_SECRET_LENGTH = 32
# Random hex or base64 has more than this. "change-me-change-me-…" and "xxxx…" don't.
MIN_JWT_SECRET_VARIETY = 10
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
_ENCRYPTED_SSLMODES = {"require", "verify-ca", "verify-full"}
DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-6"


class Settings(BaseSettings):
    """Runtime configuration, read from environment variables / backend/.env."""

    # hide_input_in_errors: a bad DATABASE_URL or secret must not be echoed into startup logs.
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", hide_input_in_errors=True)

    app_name: str = "RoleRadar Backend"
    environment: Literal["development", "test", "production"] = "development"
    # Set by Render itself on everything it runs.
    render: bool = False
    render_external_hostname: str | None = None
    # Comma-separated Host headers to answer to. On Render the default is the service's own name.
    allowed_hosts: str = ""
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

    @property
    def is_production(self) -> bool:
        """True on Render even if ENVIRONMENT was forgotten, so that can't turn the checks off."""
        return self.environment == "production" or self.render

    @property
    def trusted_hosts(self) -> list[str]:
        hosts = [host.strip() for host in self.allowed_hosts.split(",") if host.strip()]
        if not hosts and self.render_external_hostname:
            hosts = [self.render_external_hostname]
        return hosts

    @model_validator(mode="after")
    def refuse_unsafe_production(self) -> Self:
        """Messages name the setting and never its value: they end up in the host's logs."""
        if not self.is_production:
            return self
        secret = self.internal_jwt_secret.get_secret_value() if self.internal_jwt_secret else ""
        if not secret:
            raise ValueError("INTERNAL_JWT_SECRET is required in production")
        if len(set(secret)) < MIN_JWT_SECRET_VARIETY:
            raise ValueError("INTERNAL_JWT_SECRET is too repetitive. Use: openssl rand -hex 32")
        if not self.database_url:
            raise ValueError("DATABASE_URL is required in production")
        if not _is_local_or_encrypted(self.database_url):
            raise ValueError("DATABASE_URL must include sslmode=require in production")
        if not self.trusted_hosts or "*" in self.trusted_hosts:
            raise ValueError("ALLOWED_HOSTS must list this service's host names in production")
        if self.anthropic_base_url or self.job_boards_base_url:
            raise ValueError("ANTHROPIC_BASE_URL and JOB_BOARDS_BASE_URL are only for tests")
        return self


def _is_local_or_encrypted(database_url: str) -> bool:
    try:
        url = make_url(database_url)
    except ArgumentError:
        raise ValueError("DATABASE_URL is not a valid URL") from None
    # ?host= wins over the host in the URL.
    host = url.query.get("host") or url.host
    return host in _LOCAL_HOSTS or url.query.get("sslmode") in _ENCRYPTED_SSLMODES


@lru_cache
def get_settings() -> Settings:
    return Settings()
