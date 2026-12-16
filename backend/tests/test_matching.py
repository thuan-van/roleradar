import time

import pytest

from app.matching.extract import _key, skill_names, with_implied
from app.matching.roles import Role
from app.matching.score import NoSkillsError, find_requirements, score_match
from app.matching.skills import SKILLS, SKILLS_BY_NAME

BACKEND_JOB = """Software Engineer, New Grad - Backend
Our payments platform settles transactions for small shops. You will scale that platform and keep
payments and transactions reliable.

What you'll do
- Design REST APIs and microservices
- Write unit tests

Requirements:
- Coding experience in one or more of the following languages: Python, Java, or C++
- PostgreSQL or MySQL
- Data structures and algorithms

Nice to have
- Strong communication skills
- Docker, Kubernetes

Benefits
- Networking events. Go above and beyond, react quickly.
"""


def requirements(text: str) -> list[tuple[tuple[str, ...], bool]]:
    return [(item.any_of, item.preferred) for item in find_requirements(text)]


# --- The skill data ---------------------------------------------------------------------------


def test_no_name_belongs_to_two_skills():
    owners: dict[str, str] = {}
    for skill in SKILLS:
        for alias in {_key(a.lower()) for a in (*skill.aliases, *skill.cased, *skill.ambiguous)}:
            assert owners.setdefault(alias, skill.name) == skill.name, alias


def test_every_skill_is_unique_and_implies_real_skills():
    assert len(SKILLS_BY_NAME) == len(SKILLS)
    for skill in SKILLS:
        assert set(skill.implies) <= SKILLS_BY_NAME.keys() - {skill.name}


@pytest.mark.parametrize("skill", SKILLS, ids=lambda skill: skill.name)
def test_every_spelling_is_found(skill):
    for alias in (*skill.aliases, *skill.cased, *skill.ambiguous):
        assert skill.name in skill_names(f"Skills: {alias}, Fortnite, {alias}, TypeScript, {alias}")


# --- Finding skills ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Postgres", {"PostgreSQL"}),
        ("POSTGRESQL", {"PostgreSQL"}),
        ("React.js, ReactJS and React", {"React"}),
        ("node js / NodeJS", {"Node.js"}),
        ("k8s", {"Kubernetes"}),
        ("golang", {"Go"}),
        ("machine\nlearning", {"Machine Learning"}),
        ("JavaScript", {"JavaScript"}),
        ("React Native", {"React Native"}),
        ("C/C++", {"C", "C++"}),
        ("C# and .NET", {"C#", ".NET"}),
        ("ASP.NET Core", {".NET"}),
        ("CI/CD.", {"CI/CD"}),
        ("Python, Go, and C", {"Python", "Go", "C"}),
        ("python, go, rust", {"Python", "Go", "Rust"}),
        ("experience in Go", {"Go"}),
        ("Java and Spring", {"Java", "Spring"}),
        ("R, Julia", {"R", "Julia"}),
        ("Développeur Python – 日本語 Java", {"Python", "Java"}),
    ],
)
def test_finds_skills(text, expected):
    assert skill_names(text) == expected


@pytest.mark.parametrize(
    "text",
    [
        "Go above and beyond",
        "React quickly and express yourself",
        "we react to change",
        "a swift response in spring",
        "R&D, C-level, Go-to-market, Washington, D.C.",
        "Excel in a fast-paced environment",
        "a spark of curiosity and the rest of the team",
        "networking events",
        "javascripting pythonic",
        "github.com/ada",
        "",
    ],
)
def test_ignores_ordinary_words(text):
    assert skill_names(text) == set()


def test_an_ordinary_word_near_a_skill_is_still_ignored():
    assert skill_names("Go above and beyond with Python") == {"Python"}
    assert skill_names("Spring 2027 internship, Java") == {"Java"}


def test_implied_skills_go_one_way():
    assert with_implied({"PostgreSQL"})["SQL"] == "PostgreSQL"
    assert with_implied({"Next.js"})["JavaScript"] == "Next.js"
    assert "PostgreSQL" not in with_implied({"SQL"})
    assert with_implied({"SQL", "PostgreSQL"})["SQL"] == "SQL"


# --- Reading a job description ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Python, Java, or Go", [("Python", "Java", "Go")]),
        ("Python and SQL", [("Python",), ("SQL",)]),
        ("Python, SQL", [("Python",), ("SQL",)]),
        ("Docker and Python or Java", [("Docker",), ("Python", "Java")]),
        ("one of: Python, Java\n- Docker\n- SQL", [("Python", "Java"), ("Docker",), ("SQL",)]),
        (
            "one or more of the following languages: Python, Java, C++",
            [("Python", "Java", "C++")],
        ),
        ("languages such as Python, Java, and Go", [("Python", "Java", "Go")]),
        ("Python. Python or Java", [("Python",)]),
        ("Postgres, PostgreSQL", [("PostgreSQL",)]),
    ],
)
def test_either_or_lists(text, expected):
    assert [any_of for any_of, _ in requirements(text)] == expected


def test_preferred_skills():
    found = dict(requirements(BACKEND_JOB))
    assert found[("Docker",)] and found[("Kubernetes",)]
    assert not found[("Python", "Java", "C++")] and not found[("REST APIs",)]
    assert requirements("Python required. Docker is a plus.") == [
        (("Python",), False),
        (("Docker",), True),
    ]
    assert requirements("- Docker\n- Kubernetes (preferred)") == [
        (("Docker",), False),
        (("Kubernetes",), True),
    ]


def test_a_skill_is_required_if_any_mention_requires_it():
    assert requirements("Docker is a plus. You will use Docker.") == [(("Docker",), False)]


# --- Scoring ----------------------------------------------------------------------------------


def test_realistic_resumes_rank_sensibly():
    strong = """Backend projects in Python and FastAPI with PostgreSQL and Docker. Built REST APIs
    and microservices that processed payments transactions. pytest. Data structures, algorithms."""
    partial = "Python scripts, SQL, Git. Coursework in algorithms and data structures."
    poor = "Marketing coordinator. Ran social campaigns and events."
    scores = [score_match(text, BACKEND_JOB, None).score for text in (strong, partial, poor)]
    assert scores[0] >= 80
    assert 20 <= scores[1] <= 60
    assert scores[2] <= 10


def test_breakdown_adds_up_and_names_what_matched():
    result = score_match("Postgres, Python, payments", BACKEND_JOB, "Backend Engineer")
    parts = (result.skills, result.keywords, result.role)
    assert [part.weight for part in parts] == [70, 20, 10]
    assert sum(part.points for part in parts) == pytest.approx(result.score, abs=0.7)
    assert [item.matched_by for item in result.matched_skills] == ["Python", "PostgreSQL"]
    assert all(item.matched_by is None for item in result.missing_skills)
    assert result.matched_keywords == ["payments"]
    assert result.missing_keywords == ["platform", "transactions"]
    assert result.job_roles == [Role.BACKEND]


def test_parts_that_cannot_be_judged_give_up_their_weight():
    result = score_match("Python", "We use Python and Docker and SQL here.", None)
    assert (result.skills.weight, result.keywords.weight, result.role.weight) == (100, 0, 0)
    assert result.score == 33


def test_preferred_skills_count_half():
    assert score_match("Python", "Python required. Docker is a plus.", None).score == 67


def test_extremes():
    job = "Python, Docker and SQL."
    assert score_match("Python Docker SQL", job, None).score == 100
    assert score_match("Chef", job, None).score == 0


def test_few_skills_are_flagged():
    assert score_match("", "Python and SQL", None).few_skills
    assert not score_match("", "Python and SQL and Docker", None).few_skills


@pytest.mark.parametrize("job", ["", "Warm, friendly barista wanted. Go make great coffee!" * 4])
def test_a_job_without_skills_is_not_scored(job):
    with pytest.raises(NoSkillsError):
        score_match("Python", job, "Backend Engineer")


def test_the_same_input_gives_the_same_result():
    results = [score_match("Python, Docker", BACKEND_JOB, None) for _ in range(3)]
    assert results[0] == results[1] == results[2]


def test_adding_a_missing_skill_never_lowers_the_score():
    resume = "Python"
    result = score_match(resume, BACKEND_JOB, None)
    while result.missing_skills:
        resume += f"\n{result.missing_skills[0].any_of[0]}"
        improved = score_match(resume, BACKEND_JOB, None)
        assert improved.score >= result.score
        assert len(improved.missing_skills) < len(result.missing_skills)
        result = improved


@pytest.mark.parametrize(
    ("title", "resume", "points"),
    [
        ("Backend Engineer", "Built backend services", 1),
        ("Backend Engineer", "FastAPI, PostgreSQL", 1),
        ("Backend Engineer", "full-stack developer", 1),
        ("Full Stack Engineer", "React, CSS", 0.5),
        ("iOS Engineer", "React, CSS", 0),
    ],
)
def test_role_alignment(title, resume, points):
    role = score_match(resume, "Python", title).role
    assert role.points == pytest.approx(role.weight * points, abs=0.1)


def test_the_title_decides_the_role_before_the_description():
    assert score_match("", BACKEND_JOB, "iOS Engineer").job_roles == [Role.MOBILE]
    assert score_match("", BACKEND_JOB, "Software Engineer").job_roles == [Role.BACKEND]


STUDENT = "B.S. expected May 2027. Python, Docker, SQL. Built backend services."
JOB = "Python, Docker and SQL."


@pytest.mark.parametrize(
    ("title", "resume", "score", "reasons"),
    [
        ("Backend Engineer", STUDENT, 100, []),
        ("Software Engineer, New Grad", STUDENT, 100, []),
        ("Technical Account Manager", STUDENT, 26, ["not_engineering", "too_senior"]),
        ("Support Engineer", STUDENT, 44, ["not_engineering"]),
        ("Staff Backend Engineer", STUDENT, 60, ["too_senior"]),
        # Not a student's resume, or no sign either way.
        ("Staff Backend Engineer", STUDENT + " Senior Software Engineer.", 100, []),
        ("Staff Backend Engineer", "Python, Docker, SQL. Backend.", 100, []),
        # Nothing to judge the kind of job or its level by.
        (None, STUDENT, 100, []),
        (" ", STUDENT, 100, []),
    ],
)
def test_jobs_that_do_not_suit_the_person_score_lower(title, resume, score, reasons):
    result = score_match(resume, JOB, title)
    assert result.score == score
    assert [item.reason for item in result.adjustments] == reasons
    parts = (result.skills, result.keywords, result.role, *result.adjustments)
    assert sum(part.points for part in parts) == pytest.approx(score, abs=0.7)


def test_other_work_gets_no_role_points_whatever_its_description_names():
    job = "Help our backend and infrastructure teams. Python, Docker and SQL."
    result = score_match(STUDENT, job, "Solutions Architect")
    assert result.job_roles == []
    assert (result.role.points, result.role.weight) == (0, 12.5)


def test_years_in_the_description_make_a_plain_title_senior():
    job = "6+ years of experience with Python, Docker and SQL."
    assert score_match(STUDENT, job, "Software Engineer").score == 60


@pytest.mark.parametrize(
    "unit",
    ["Python or ", "a ", "\n", "- one of ", "C/", "Go ", " ", "x", "data ", "Nice to have\n"],
)
def test_maximum_size_input_is_fast(unit):
    job = "Python " + (unit * 20_000)[:19_900]
    started = time.perf_counter()
    score_match((unit * 50_000)[:50_000], job, None)
    assert time.perf_counter() - started < 2
