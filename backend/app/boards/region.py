"""Tells from a posting's location whether the job can be done in the US, and whether it's remote.

Companies write locations however they like, so these are lists of names and not a full gazetteer.
A place that isn't listed gives no answer rather than a wrong one. See DECISIONS.md, ADR-017.
"""

import re

_STATES = (
    r"Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|"
    r"(?<!Tbilisi, )Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|"
    r"Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|"
    r"New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|"
    r"Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|"
    r"Virginia|Washington|Wisconsin|Wyoming|District of Columbia"
)
_STATE_CODES = (
    r"AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|"
    r"NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC"
)
_US_CITIES = (
    r"New[ -]York|NYC|San Fran\w*|SF|SSF|Bay Area|Silicon Valley|Seattle|Chicago|Boston|Austin|"
    r"Atlanta|Denver|Los Angeles|Palo Alto|Mountain View|Pittsburgh|Philadelphia|Miami|Dallas|"
    r"Houston|San Diego|Portland|Raleigh|Bellevue"
)
# "US" and "SEA" only in capitals: "us" is a word. SEA can also mean Southeast Asia, but every
# posting seen with it alone or in a list of cities meant Seattle.
_US = re.compile(
    rf"\b(?i:United States|USA|{_STATES}|{_US_CITIES})\b|\bU\.S\.|\bUS\b|\bSEA\b|\bUSCA\b"
)
_US_STATE_CODE = re.compile(rf", ?(?:{_STATE_CODES})\b")
# "Dublin, OH" and "Vancouver, WA" are in the US. These codes are left out because they are also
# country codes: "Toronto, CA", "Berlin, DE", "Bengaluru, IN", "Tel Aviv, IL", "Bogota, CO".
_US_NAMESAKE = re.compile(rf", ?(?!CA|DE|IN|IL|CO|AR)(?:{_STATE_CODES})\s*$")

_ABROAD = re.compile(
    r"\b(?:"
    # Countries and regions.
    r"Argentina|Australia|Austria|Belgium|Brazil|Bulgaria|Canada|Chile|China|Colombia|Costa Rica|"
    r"Croatia|Cyprus|Czechia|Czech Republic|Denmark|Egypt|(?<!New )England|Estonia|Finland|"
    r"France|Germany|Greece|Hong Kong|Hungary|Iceland|India|Indonesia|Ireland|Israel|Italy|Japan|"
    r"Kenya|Korea|Latvia|Lithuania|Luxembourg|Malaysia|Malta|(?<!New )Mexico|Morocco|Netherlands|"
    r"New Zealand|Nigeria|Norway|Pakistan|Peru|Philippines|Poland|Portugal|Qatar|Romania|"
    r"Saudi Arabia|Scotland|Serbia|Singapore|Slovakia|Slovenia|South Africa|Spain|Sweden|"
    r"Switzerland|Taiwan|Thailand|Turkey|Türkiye|Ukraine|United Arab Emirates|UAE|United Kingdom|"
    r"UK|Uruguay|Vietnam|Wales|EMEA|APAC|APJC?|LATAM|Latin America|ANZ|Europe|"
    # Cities and provinces.
    r"Amsterdam|Auckland|Bangalore|Bangkok|Barcelona|Beijing|Belgrade|Bengaluru|Berlin|Bogot[aá]|"
    r"British Columbia|Brussels|Bucharest|Budapest|Buenos Aires|CDMX|Copenhagen|Delhi|Dubai|"
    r"Dublin|Edinburgh|Frankfurt|Gurgaon|Gurugram|Hamburg|Helsinki|Hyderabad|Istanbul|Jakarta|"
    r"Kuala Lumpur|Lisbon|London|Madrid|Manila|Melbourne|Milan|Montr[eé]al|Mumbai|Munich|Osaka|"
    r"Oslo|Ottawa|Paris|Prague|Pune|Quebec|Québec|Riyadh|Rome|S[aã]o Paulo|Seoul|Shanghai|"
    r"Shenzhen|Stockholm|Sydney|Taipei|Tbilisi|Tel Aviv|Tokyo|Toronto|Vancouver|Vienna|Warsaw|"
    r"Z[uü]rich"
    r")\b",
    re.IGNORECASE,
)
_SEPARATOR = re.compile(r"[;•|/]|\bor\b", re.IGNORECASE)
_REMOTE = re.compile(r"\b(?:remote|distributed)\b", re.IGNORECASE)

_COUNTRY_CODE = re.compile(r"[A-Z]{2}")


def is_in_us(location: str | None) -> bool | None:
    """Whether any of the places named is in the US. None if no place is recognized."""
    answer = None
    for part in _SEPARATOR.split(location or ""):
        abroad = _ABROAD.search(part)
        if _US.search(part) or (_US_NAMESAKE if abroad else _US_STATE_CODE).search(part):
            return True
        if abroad:
            answer = False
    return answer


def is_us_country(code: object) -> bool | None:
    """For Lever's two-letter country code."""
    if not isinstance(code, str) or not _COUNTRY_CODE.fullmatch(code):
        return None
    return code == "US"


def is_remote(location: str | None) -> bool:
    return _REMOTE.search(location or "") is not None
