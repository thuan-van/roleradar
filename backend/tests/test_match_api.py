"""POST /api/v1/match, through the real app. Authentication is covered by test_route_auth.py."""

import logging
import time
from collections.abc import Iterator

import jwt
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import create_app

SECRET = "x" * 32
JOB = "We are hiring a backend engineer who knows Python, Docker and PostgreSQL. " * 2
BODY = {"resume_text": "Postgres and Python", "job_description": JOB}


@pytest.fixture
def client() -> Iterator[TestClient]:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(internal_jwt_secret=SECRET)
    now = int(time.time())
    claims = {"sub": "u", "iss": "roleradar-web", "aud": "roleradar-api", "iat": now}
    token = jwt.encode(claims | {"exp": now + 60}, SECRET, algorithm="HS256")
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as test_client:
        yield test_client


def test_scores_and_explains(client):
    response = client.post("/api/v1/match", json=BODY | {"job_title": "Backend Engineer"})
    assert response.status_code == 200
    body = response.json()
    assert 0 < body["score"] < 100
    assert body["missing_skills"] == [
        {"any_of": ["Docker"], "preferred": False, "matched_by": None}
    ]
    assert body["job_roles"] == ["backend"]
    assert body["adjustments"] == []
    assert body["scoring_version"] == "2"


def test_adjustments_are_explained(client):
    body = client.post("/api/v1/match", json=BODY | {"job_title": "Sales Engineer"}).json()
    [adjustment] = body["adjustments"]
    assert adjustment["reason"] == "not_engineering"
    assert adjustment["points"] < 0
    assert body["job_roles"] == []


def test_no_skills_has_a_code(client):
    response = client.post(
        "/api/v1/match", json=BODY | {"job_description": "Friendly barista wanted. " * 10}
    )
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "no_skills"}}


@pytest.mark.parametrize(
    "change",
    [
        {"job_description": "Python"},
        {"job_description": "x" * 20_001},
        {"resume_text": ""},
        {"resume_text": "x" * 50_001},
        {"job_title": "x" * 201},
        {"user_id": "someone-else"},
        {"job_description": None},
    ],
)
def test_rejects_invalid_input(client, change):
    assert client.post("/api/v1/match", json=BODY | change).status_code == 422


def test_accepts_the_largest_input_and_odd_characters(client):
    body = {
        "resume_text": "é\x00" * 25_000,
        "job_description": ("Python 日本語\x00 " * 2_000)[:20_000],
    }
    assert client.post("/api/v1/match", json=body).status_code == 200


def test_text_is_never_logged(client, caplog):
    caplog.set_level(logging.DEBUG)
    client.post("/api/v1/match", json=BODY)
    assert "Postgres" not in caplog.text


def test_a_batch_gives_the_same_scores_in_order(client):
    jobs = [
        {"job_description": JOB, "job_title": "Backend Engineer"},
        {"job_description": "Friendly barista wanted. " * 10},
        {"job_description": "You will write Python every day with our friendly team. " * 3},
    ]
    response = client.post(
        "/api/v1/match/batch", json={"resume_text": BODY["resume_text"], "jobs": jobs}
    )
    assert response.status_code == 200
    body = response.json()
    first, barista, python = body["results"]
    assert barista is None
    for result, job in ((first, jobs[0]), (python, jobs[2])):
        single = client.post("/api/v1/match", json=job | {"resume_text": BODY["resume_text"]})
        assert result["score"] == single.json()["score"]
        assert result["few_skills"] == single.json()["few_skills"]
    assert first["missing_skills"] == ["Docker"]
    assert python["few_skills"]
    version = client.get("/api/v1/match/version").json()
    assert version == {"scoring_version": body["scoring_version"]}


@pytest.mark.parametrize("count", [0, 21])
def test_batch_size_is_limited(client, count):
    body = {"resume_text": "Python", "jobs": [{"job_description": JOB}] * count}
    assert client.post("/api/v1/match/batch", json=body).status_code == 422


def test_batch_text_is_never_logged(client, caplog):
    caplog.set_level(logging.DEBUG)
    body = {"resume_text": "Postgres", "jobs": [{"job_description": JOB}]}
    client.post("/api/v1/match/batch", json=body)
    assert "Postgres" not in caplog.text
