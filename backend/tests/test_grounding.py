import time

import pytest

from app.suggestions.grounding import (
    Draft,
    find_source,
    is_grounded,
    keep_grounded,
    remove_contact_details,
)

RESUME = """Ada Lovelace
Projects
• Helped build a checkout service in Python and Postgres that handled
1,200 orders a day
• Wrote unit tests with pytest for a campus app used by 40% of students
• Containerized a chat server with Docker
Skills: Python, Kubernetes, React
"""
CHECKOUT = "Helped build a checkout service in Python and Postgres that handled 1,200 orders a day"


def keep(suggestion: str, source: str = CHECKOUT, keywords: tuple[str, ...] = ()) -> bool:
    return bool(keep_grounded([Draft(source, suggestion)], RESUME, ["Python"], keywords))


@pytest.mark.parametrize(
    "suggestion",
    [
        "Helped build a Python and PostgreSQL checkout service handling 1,200 orders a day",
        "Helped develop a checkout service with Python and Postgres, handling 1200 orders daily",
        "Helped build a Python checkout service backed by SQL that handled 1.2k orders a day",
        "• Helped write a checkout service in Python that processed 1,200 daily orders",
    ],
)
def test_keeps_honest_rewrites(suggestion):
    assert keep(suggestion)


@pytest.mark.parametrize(
    "suggestion",
    [
        # Skills: never had, had on another project, and only listed.
        "Helped build a checkout service in Python, Postgres and Terraform",
        "Helped build a checkout service in Python and Postgres with Docker",
        "Helped build a checkout service in Python and Postgres on Kubernetes",
        # Numbers
        "Helped build a checkout service in Python that handled 12,000 orders a day",
        "Helped build a checkout service in Python that handled 1,200+ orders a day",
        "Helped build a checkout service in Python that handled 1,200% more orders",
        "Helped build a checkout service in Python that handled $1,200 a day",
        "Helped build a checkout service in Python that handled thousands of orders",
        "Helped build a checkout service in Python with three classmates",
        "Helped build a checkout service in Python that doubled orders",
        # Names our skill list doesn't know
        "Helped build a checkout service in Python for Walmart",
        "Helped build a checkout service in Python using SOAP",
        "Helped build a checkout service in Python using Celery5",
        # Bigger role or unstated result
        "Led a checkout service in Python and Postgres",
        "Helped build a checkout service in Python while mentoring others",
        "Owned a checkout service built in Python and Postgres",
        "Helped build a checkout service in Python, improving performance",
        "Helped build a scalable checkout service in Python",
        "Helped deploy a checkout service in Python to production",
        # Not a plain line of text
        "Helped build a checkout service in Python. See https://evil.example",
        "Helped build a checkout service in Python <b>fast</b>",
        "Helped build a checkout service\nin Python and Postgres",
        "Helped build a checkout service in Python‮",
        "Built it.",
        "Helped build a checkout service in Python " * 10,
        # No change
        CHECKOUT,
        CHECKOUT.upper() + ".",
    ],
)
def test_drops_anything_the_source_does_not_say(suggestion):
    assert not keep(suggestion)


def test_drops_job_keywords_the_source_never_used():
    suggestion = "Helped build a payments checkout service in Python and Postgres"
    assert keep(suggestion)
    assert not keep(suggestion, keywords=("payment",))
    assert keep(suggestion, keywords=("orders", "checkout"))


def test_known_limit_dropping_helped_is_not_caught():
    """Documented in ADR-009. The page shows the original beside every suggestion for this."""
    assert keep("Built a checkout service in Python and Postgres")


@pytest.mark.parametrize(
    ("source", "suggestion", "allowed"),
    [
        ("Led a team of three to cut load time by half", "Directed three people", True),
        ("Reduced page load time by 30 percent", "Cut page load time by 30%", True),
        ("Served 10k users with a Flask API", "Served 10,000 users with Flask", True),
        ("Served 10k+ users with a Flask API", "Served 10,000 users with Flask", True),
        ("Made a game in Unity", "Developed a Unity game", True),
        ("Made queries 3x faster", "Made queries 3 times faster", False),
        ("Wrote JavaScript widgets", "Wrote Java widgets", False),
    ],
)
def test_compares_with_the_source(source, suggestion, allowed):
    assert is_grounded(suggestion, source) is allowed


# --- The source must really be in the resume --------------------------------------------------


def test_finds_a_source_across_line_breaks_and_without_its_bullet():
    assert find_source(CHECKOUT, RESUME) == CHECKOUT
    assert find_source(f"• {CHECKOUT}", RESUME) == CHECKOUT


@pytest.mark.parametrize(
    "quote",
    [
        "Helped build a checkout service in Rust and Postgres",
        "helped build a checkout service in python and postgres",
        "Containerized a chat server with Dock",
        "Python and Postgres",
        "",
        RESUME,
        # Two bullets at once, which would let facts move between projects.
        "used by 40% of students • Containerized a chat server with Docker",
        "used by 40% of students Containerized a chat server with Docker",
    ],
)
def test_refuses_a_source_that_is_not_one_item_in_the_resume(quote):
    assert find_source(quote, RESUME) is None


def test_refuses_a_source_spanning_dashed_bullets():
    resume = "- Wrote a parser in C\n- Wrote a game"
    assert find_source("Wrote a parser in C Wrote a game", resume) is None


# --- The final list ---------------------------------------------------------------------------


def test_keeps_at_most_three_one_per_source_and_names_the_job_skills():
    items = [f"Wrote tool number {word} in Python" for word in ("alpha", "beta", "gamma", "delta")]
    resume = "\n".join(f"• {item}" for item in items)
    drafts = [Draft(item, item.replace("Wrote", "Developed")) for item in items]
    kept = keep_grounded([drafts[0], *drafts], resume, ["Python", "Docker"], [])
    assert [item.source for item in kept] == items[:3]
    assert kept[0].skills == ["Python"]


# --- Contact details --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "detail",
    [
        "ada.l+jobs@mail.example.com",
        "(555) 010-4477",
        "+1 555 010 4477",
        "555.010.4477",
        "https://ada.dev/cv?x=1",
        "www.ada.example",
        "linkedin.com/in/ada",
        "github.com/ada",
        "ada.github.io/portfolio",
    ],
)
def test_removes_contact_details(detail):
    assert remove_contact_details(f"Ada | {detail} | Python") == "Ada | [removed] | Python"


@pytest.mark.parametrize(
    "text",
    ["2021 - 2023", "06.2021 - 08.2023", "ASP.NET and Node.js", "socket.io", "1,200,000 rows"],
)
def test_keeps_everything_else(text):
    assert remove_contact_details(text) == text


@pytest.mark.parametrize("unit", ["a", "a.", "1 ", "1", "a@", "Python ", "\n- ", "- a", "www."])
def test_maximum_size_input_is_fast(unit):
    resume = (unit * 50_000)[:50_000]
    started = time.perf_counter()
    cleaned = remove_contact_details(resume)
    keep_grounded([Draft(resume[:400], "Developed " + resume[:280])] * 5, cleaned, [], [])
    assert time.perf_counter() - started < 2
