"""Where a posting is and what language it's in. The locations are as real boards wrote them."""

import pytest

from app.boards.language import is_english
from app.boards.normalize import Source, normalize
from app.boards.region import is_in_us, is_remote, is_us_country
from tests.test_boards import greenhouse_job, lever_job


@pytest.mark.parametrize(
    "location",
    [
        "New York, NY",
        "Massachusetts - Boston",
        "Washington, D.C.",
        "San Francisco, CA • New York, NY • United States",
        "US-Remote",
        "Remote (U.S.)",
        "sf, nyc",
        "SEA",
        "San Francsico",
        "Kitsap, WA",
        "New Mexico",
        # Some of the places are in the US, so the job can be done there.
        "US / Canada",
        "Toronto, Seattle, San Francisco, New York",
        "London OR New York",
        "Bellevue, Washington; Vancouver, Canada",
        # Named after a place abroad.
        "Dublin, OH",
        "Vancouver, WA",
        "Paris, TX",
        "Atlanta, Georgia",
    ],
)
def test_places_in_the_us(location):
    assert is_in_us(location) is True


@pytest.mark.parametrize(
    "location",
    [
        "London, United Kingdom",
        "Paris, France",
        "Remote - India",
        "CA-Toronto; CA-Remote",
        "Mexico City",
        "EMEA",
        "Montréal, Canada",
        "Zürich, Switzerland",
        "Tbilisi, Georgia",
        # These aren't California, Delaware, Indiana or Illinois.
        "Toronto, CA",
        "Berlin, DE",
        "Bengaluru, IN",
        "Tel Aviv, IL",
        "Perth, WA, Australia",
    ],
)
def test_places_abroad(location):
    assert is_in_us(location) is False


@pytest.mark.parametrize(
    "location", [None, "", "Remote", "Hybrid", "N/A", "Work with us", "Distributed", "New England"]
)
def test_unknown_places_get_no_answer(location):
    assert is_in_us(location) is None


def test_country_codes():
    assert [is_us_country(code) for code in ("US", "FR", "", None, 5, "usa")] == [
        True,
        False,
        None,
        None,
        None,
        None,
    ]


def test_remote():
    assert all(map(is_remote, ["Remote - US", "US-Remote", "Distributed; Hybrid"]))
    assert not any(map(is_remote, [None, "Hybrid", "Remotely, MS"]))


def greenhouse(location: str, offices: object):
    changes = {"location": {"name": location}, "offices": offices}
    [job] = normalize(Source.GREENHOUSE, {"jobs": [greenhouse_job(**changes)]}).jobs
    return job.location, job.is_us, job.remote


AUSTIN = {"name": "Austin, TX", "location": "Austin, TX, United States"}


def test_greenhouse_offices_are_used_when_the_location_names_no_place():
    assert greenhouse("Hybrid", [AUSTIN]) == ("Hybrid · Austin, TX", True, False)
    assert greenhouse("Distributed", [{"name": "Remote India", "location": None}]) == (
        "Distributed · Remote India",
        False,
        True,
    )
    assert greenhouse("N/A", [{"name": "US"}]) == ("US", True, False)
    assert greenhouse("Hybrid", []) == ("Hybrid", None, False)
    assert greenhouse("Hybrid", "junk") == ("Hybrid", None, False)
    # The posting's own location counts for more.
    assert greenhouse("Paris, France", [AUSTIN]) == ("Paris, France", False, False)


def test_lever_country_is_used_when_the_location_names_no_place():
    def is_us(location: str, country: object):
        changes = {"categories": {"location": location}, "country": country}
        return normalize(Source.LEVER, [lever_job(**changes)]).jobs[0].is_us

    assert is_us("Home", "US") is True
    assert is_us("Home", "FR") is False
    assert is_us("Home", None) is None
    assert is_us("London, United Kingdom", "US") is False


ENGLISH = (
    "You will build data pipelines in Python and work with engineers on our platform. We are "
    "looking for people who want to learn, ask questions and care about the quality of their code."
)
FOREIGN = {
    "French": "Vous allez concevoir des solutions pour nos clients avec une équipe de "
    "développeurs. Vous travaillez en Python et vous participez à la vie de l'équipe dans nos "
    "bureaux de Paris.",
    "German": "Du entwickelst mit unserem Team die Plattform und arbeitest an der Architektur. "
    "Wir suchen eine Person, die Erfahrung mit Python und SQL hat und gerne im Team arbeitet, "
    "um Neues zu lernen.",
    "Spanish": "Trabajarás con el equipo de ingeniería para crear los servicios que usan "
    "nuestros clientes. Buscamos una persona con experiencia en Python y que quiera aprender "
    "más cada día.",
    "Portuguese": "Você vai trabalhar com o time de engenharia para criar os serviços que "
    "nossos clientes usam. Buscamos uma pessoa com experiência em Python e que não tenha medo "
    "de aprender.",
    "Italian": "Lavorerai con il team di ingegneria per creare i servizi che usano i nostri "
    "clienti. Cerchiamo una persona con esperienza in Python e che sono curiosi del nostro "
    "lavoro nel cloud.",
    "Dutch": "Je werkt met het team aan onze diensten voor klanten. Wij zoeken een collega met "
    "ervaring in Python en zin om te leren. Het kantoor is in Amsterdam en je werkt op een "
    "fijne plek.",
    "Polish": "Będziesz pracować w zespole nad platformą dla naszych klientów. Szukamy osoby, "
    "która zna Python i chce się uczyć. Praca jest w biurze w Warszawie lub zdalnie, a zespół "
    "spotyka się co tydzień.",
    "Japanese": "お客様のためにクラウドサービスを開発するエンジニアを募集しています。"
    "Pythonの経験がある方を歓迎します。東京のオフィスでチームと一緒に働きます。"
    "新しい技術を学ぶ意欲のある方からのご応募をお待ちしております。",
}


def test_english():
    assert is_english(ENGLISH) is True
    # A few foreign names and words don't matter.
    assert is_english(ENGLISH + " Our offices are in São Paulo, La Défense and Den Haag.") is True


@pytest.mark.parametrize("language", FOREIGN)
def test_other_languages(language):
    assert is_english(FOREIGN[language]) is False
    # Palantir's French postings end in as much English legal text.
    assert is_english(f"{FOREIGN[language]}\n\n{ENGLISH}") is False


def test_too_little_text_to_tell():
    assert is_english(None) is None
    assert is_english("Solve hard problems. Java") is None
