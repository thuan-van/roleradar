"""Levels, engineering or not, and early-career resumes. The titles are from real job boards."""

import pytest

from app.matching.seniority import find_seniority, is_early_career, is_engineering_title


@pytest.mark.parametrize(
    "title",
    [
        "Software Engineer",
        "Software Engineer, Sales Tools",
        "Software Engineer - Developer Productivity",
        "Year at Palantir - Forward Deployed Software Engineer, Internship - Commercial",
        "Forward Deployed Engineer- Montreal, CA",
        "PhD Intern, Security Engineer (2027)",
        "Manager II, Engineering - Datadog Agent SDLC",
        "Member of Technical Staff - Workers AI Applied Research",
        "Web Application Developer - Defense",
        "Gameplay Programmer",
        "Data Science Intern (2027 Start)",
        "Site Reliability Engineer",
    ],
)
def test_engineering_titles(title):
    assert is_engineering_title(title)


@pytest.mark.parametrize(
    "title",
    [
        "Technical Account Manager",
        "Solutions Architect, Canada",
        "Sr. Specialist Solutions Engineer - AI & ML",
        "Enterprise Sales Engineer - NYC",
        "Manager, Field Engineering - Retail",
        "Senior Customer Engineer (Pre-sales), Shanghai",
        "Technical Support Engineer 2, Premier - Sao Paulo",
        "Staff Product Manager, Developer Products",
        "Technical Program Manager, Infrastructure",
        "Product Marketing Manager, Machine Learning",
        "Staff Developer Advocate, Open Source",
        "Sr. Recruiter, GTM - Field Engineering (Contract)",
        "Executive Assistant - Developer Platform",
        "Sr. Director, Developer GTM",
        "Product Designer, New Grad",
        "Office Coordinator",
        "",
    ],
)
def test_other_titles(title):
    assert not is_engineering_title(title)


@pytest.mark.parametrize(
    ("title", "level"),
    [
        ("Software Engineer, Internship - Infrastructure", "intern"),
        ("Software Engineering Intern (2027 Start) - London", "intern"),
        ("Software Engineer Co-op", "intern"),
        ("Software Engineer, New Grad", "entry"),
        ("Associate Software Engineer - 2027 Start Dates", "entry"),
        ("Full Stack Engineer, Early Career", "entry"),
        ("Jr. Web Developer", "entry"),
        ("Software Engineer I", "entry"),
        ("Software Engineer II", "mid"),
        ("Backend Engineer III, User Safety", "mid"),
        ("Software Engineer IV", "senior"),
        ("Senior Software Engineer", "senior"),
        ("Sr Software Engineer", "senior"),
        ("Staff Engineer, Ads", "senior"),
        ("Engineering Manager", "senior"),
        ("Associate Director - Link Strategy", "senior"),
        ("Senior Associate - Client Analytics Services", "senior"),
        # Words that only look like a level.
        ("Staff Software Engineer - Database Engine Internals", "senior"),
        ("Software Engineer - Database Engine Internals", "mid"),
        ("Backend Engineer, International", "mid"),
        ("Software Engineer - Storage I/O", "mid"),
        ("Software Engineer I/O", "mid"),
        ("Member of Technical Staff", "mid"),
    ],
)
def test_the_title_gives_the_level(title, level):
    assert find_seniority(title, "Build things.") == level


@pytest.mark.parametrize(
    ("description", "level"),
    [
        ("", "mid"),
        ("1+ years of experience", "entry"),
        ("0-2 years of experience", "entry"),
        ("2–12+ years of professional experience", "mid"),
        ("3 to 5 yrs building services", "mid"),
        ("5+ years of experience, including 1+ years with Go", "senior"),
        ("2+ years of experience\n6+ years of software development", "senior"),
        ("2+ years of experience\nNice to have:\n- 8+ years of experience", "mid"),
        ("8+ years of experience is a plus.", "mid"),
        ("Our team has 30 years of experience", "mid"),
        ("We were founded 12 years ago", "mid"),
        ("A 401k and 100 years of experience", "mid"),
    ],
)
def test_years_decide_when_the_title_does_not(description, level):
    assert find_seniority("Software Engineer", description) == level


def test_the_title_wins_over_the_years():
    assert find_seniority("Software Engineer, New Grad", "5+ years of experience") == "entry"


@pytest.mark.parametrize(
    ("resume", "expected"),
    [
        ("B.S. in Computer Science, expected May 2027", True),
        ("Software Engineering Intern, Acme, 2025", True),
        ("Acme University, B.S. 2026\nFreelance developer, 2025 - 2026", True),
        ("Intern, 2015\nSenior Software Engineer, 2020 - 2026", False),
        ("Intern, 2015\n5+ years of experience in Java", False),
        ("Acme University, B.S. 2016\nSoftware Engineer, 2016 - 2026", False),
        ("Python and PostgreSQL developer", False),
        ("Senior at Acme University, expected 2027", True),
        ("", False),
    ],
)
def test_early_career_resumes(resume, expected):
    assert is_early_career(resume) is expected
