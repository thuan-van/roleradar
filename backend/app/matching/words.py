"""Frequent terms in a job description, beyond named skills."""

import re
from collections import Counter

from app.matching.extract import Mention

MAX_TERMS = 15
MIN_COUNT = 2

_WORD = re.compile(r"(?<![\w@./])[^\W\d_]{4,}(?![\w@]|\.\w)")

# Common words, and job-ad language that says nothing about fit.
_STOPWORDS = """
able about above accommodation accommodations across advance affirmative after again against ahead
almost along already also although always ambitious among annual another anyone anything applicant
applicants application applications apply applying around bachelor bachelors background base based
basic basis because become been before behind being believe belong below benefit benefits best
better between beyond bonus both bring build building built business candidate candidates cannot
career careers citizenship collaborate collaborating collaboration collaborative colleagues color
come comfortable commitment committed communicate communication community company compensation
competitive computer consider consideration contribute contributing could cover create creating
criminal culture current currently customer customers daily deep deeply degree deliver delivering
demonstrated dental description desired develop developer developers developing development
different directly disability diverse diversity does doing done down drive driven during each
early either else employee employees employer employment engineer engineering engineers enjoy
ensure environment equal equity equivalent even ever every everyone everything excellent excited
exciting experience experienced experiences familiar familiarity fast feature features federal
field find first flexible following forward founded from full fulltime fully gain gender general
give given going good graduate graduates graduating great grow growing growth hands hard have
having health help helping here high highly hire hiring hold holidays home hour hours however
human hybrid ideal ideally ideas identity impact important improve improving include included
includes including inclusion inclusive industry inside instead insurance interest interested
intern interns internship internships interview into itself join just keep kind know knowledge
large larger last latest lead leading learn learning least legal less level life like little local
location long look looking love made main maintain maintaining major make making many master
masters matter mean meaningful mentor mentorship might minimum mission modern month months more
most move much multiple must myself national need needed needs negotiable never next nice offer
office often once only onsite onto open opportunities opportunity orientation origin other others
ours outside over overall package paid parental part partner partners passion passionate people
perks person place play plus point position possible practical practice practices preferred prior
privacy problem problems process processes product products professional program programs project
projects protected proven provide provided provider providing qualification qualifications
qualified quickly race rather ready real really recruiter recruiting regard regardless related
relevant religion remote require required requirement requirements requires responsibilities
responsibility responsible resume right role roles salary same school science seeking several
sexual share should show side similar simple since skill skilled skills small software solid
solution solutions solve solving some someone something sponsorship stakeholders start startup
state status still strong student students such support supporting sure system systems take taking
team teammates teams technical technologies technology than thank that their them themselves then
there these they thing things think this those through throughout time times title today together
tool tools toward towards true truly turn under understand understanding unique united university
until upon used useful user using usually vacation value values variety various very veteran
veterans visa vision want wants week weekly weeks well were what whatever when where whether which
while will with within without word work worked working works world worth would write writing
written year years your yours yourself
"""


def stem(word: str) -> str:
    """Crude on purpose: "pipelines" and "pipeline", "deploying" and "deployed" become equal."""
    word = word.lower()
    if word.endswith("ies") and len(word) > 5:
        return word[:-3] + "y"
    for suffix in ("ing", "ed", "es", "s"):
        if word.endswith(suffix) and not word.endswith("ss") and len(word) - len(suffix) >= 4:
            word = word[: -len(suffix)]
            break
    # "scale", "scales" and "scaling" all end up as "scal".
    return word[:-1] if word.endswith("e") and len(word) > 4 else word


def stems(text: str) -> set[str]:
    return {stem(match[0]) for match in _WORD.finditer(text)}


_STOP_STEMS = frozenset(stem(word) for word in _STOPWORDS.split())


def frequent_terms(text: str, exclude: list[list[Mention]]) -> list[str]:
    """Up to MAX_TERMS words used at least MIN_COUNT times, most frequent first."""
    skill_spans = bytearray(len(text))
    for run in exclude:
        for mention in run:
            skill_spans[mention.start : mention.end] = b"\x01" * (mention.end - mention.start)

    counts: Counter[str] = Counter()
    shown: dict[str, str] = {}
    ordinary: set[str] = set()
    mid_sentence_name: set[str] = set()
    for match in _WORD.finditer(text):
        word = match[0]
        key = stem(word)
        if any(skill_spans[match.start() : match.end()]) or key in _STOP_STEMS:
            continue
        counts[key] += 1
        shown.setdefault(key, word.lower())
        if word[0].islower():
            ordinary.add(key)
        elif re.search(r"[a-z,] $", text[max(0, match.start() - 2) : match.start()]):
            mid_sentence_name.add(key)

    # Always capitalized, even mid-sentence: the company's name, a city, a product.
    names = mid_sentence_name - ordinary
    terms = [key for key, count in counts.items() if count >= MIN_COUNT and key not in names]
    # sorted() is stable, so ties keep the order they appear in the text.
    return [shown[key] for key in sorted(terms, key=lambda key: -counts[key])[:MAX_TERMS]]
