"""Tells whether a job description is in English. Rules only, with no clock or model.

A posting counts as not English if a good part of it is in another language, because some open in
French and end with the company's standard English legal text. See DECISIONS.md, ADR-017.
"""

import re

MIN_WORDS = 20
# In 4,291 real postings, Japanese and Korean ones had 21-59% other letters. The rest had none.
_OTHER_LETTERS = 0.2
# Postings in these languages had 9.6-20% of such words, and English ones at most 2.8%.
_OTHER_WORDS = 0.06

_LAST_LATIN_LETTER = "ɏ"
_WORD = re.compile(r"[^\W\d_]+")

# Very common words that aren't also English ones, so "die", "an" and "to" are left out.
_FUNCTION_WORDS = [
    frozenset(words.split())
    for words in (
        # French, German, Spanish, Portuguese, Italian, Dutch, Polish.
        "le la les des du et une vous nous pour dans avec sur est votre nos aux",
        "der das und mit für wir sie ist ein eine den von zu auf im unsere",
        "el los las del y una para con por que en tu nuestro se como más",
        "os da dos das uma para com por que em você nosso não mais",
        "il gli della di una per con che sono nel del le tuo",
        "het een en van voor met je wij zijn op ons jij bij aan",
        "w z na do się jest oraz dla i nie że przez od lub ze po",
    )
]


def is_english(text: str | None) -> bool | None:
    """None if there is too little text to tell."""
    text = text or ""
    letters = [character for character in text if character.isalpha()]
    # Before counting words: Japanese doesn't put spaces between them.
    if len(letters) >= MIN_WORDS * 4:
        other = sum(letter > _LAST_LATIN_LETTER for letter in letters)
        if other >= _OTHER_LETTERS * len(letters):
            return False
    words = _WORD.findall(text.lower())
    if len(words) < MIN_WORDS:
        return None
    return not any(
        sum(word in common for word in words) >= _OTHER_WORDS * len(words)
        for common in _FUNCTION_WORDS
    )
