"""Names other people see (round 7, November 30, 2026; docs/invariants.md 112).

A display name is shown to a partner, a challenge's members and a split group, and goes into an
invite email to a stranger; a challenge's name is shown to its members. So a name is ordinary
text in any language: never a link, markup, a control character (a line break would end an
email header), or an invisible or direction-flipping character (a name that looks like another).
"""

from __future__ import annotations

import re
import unicodedata

NAME_MAX = 40
# Control, format (zero-width, direction overrides), private-use, surrogate, unassigned, line and
# paragraph separators.
_HIDDEN = frozenset({"Cc", "Cf", "Co", "Cs", "Cn", "Zl", "Zp"})
# Link and markup shapes: never in a name.
_LINKISH = re.compile(r"[\[\]<>]|://|www\.", re.IGNORECASE)
_SPACES = re.compile(r"\s+")
# The product's own name, so nobody is "Qash Support" (owner decision, November 30, 2026): looked
# for with case, accents, spacing and punctuation ignored, and common lookalike letters read as
# the Latin ones (Cyrillic а ѕ һ ԛ, Greek α, the fullwidth forms through NFKC).
_LOOKALIKE = str.maketrans({"а": "a", "α": "a", "ѕ": "s", "һ": "h", "ԛ": "q", "ɋ": "q"})


def _says_qash(name: str) -> bool:
    """Inside any one word ("MyQashHelp", "Q.A.S.H"), or spelled out a letter at a time ("Q a s
    h"), but never across words, so "Ali Q. Ashford" stays a name."""
    folded = unicodedata.normalize("NFKD", unicodedata.normalize("NFKC", name).casefold())
    words = [
        "".join(ch for ch in w.translate(_LOOKALIKE) if ch.isalpha() and ch.isascii())
        for w in folded.split()
    ]
    run = ""
    for w in words:
        if "qash" in w:
            return True
        run = run + w if len(w) == 1 else ""
        if "qash" in run:
            return True
    return False


# What an email says when a stored name doesn't pass (one kept from before this rule).
EMAIL_STAND_IN = "A Qash member"


class NameRefused(ValueError):
    pass


def clean_name(text: str, *, max_len: int = NAME_MAX) -> str:
    """The name as kept: NFC, spaces tidied. Raises NameRefused for anything else."""
    name = unicodedata.normalize("NFC", text)
    if any(unicodedata.category(ch) in _HIDDEN for ch in name if ch != " "):
        raise NameRefused("hidden_character")
    name = _SPACES.sub(" ", name).strip()
    if not name or len(name) > max_len:
        raise NameRefused("length")
    if _LINKISH.search(name):
        raise NameRefused("link")
    if _says_qash(name):
        raise NameRefused("product_name")
    if not any(unicodedata.category(ch)[0] in "LN" for ch in name):
        raise NameRefused("no_letter")
    return name


def refusal_code(exc: NameRefused) -> str:
    """The API's word for a refused name: `reserved_name` for the product's own, else
    `invalid_name`."""
    return "reserved_name" if str(exc) == "product_name" else "invalid_name"


def for_email(name: str | None) -> str:
    """A name safe to put in an email's words: itself when it passes the rule, else a stand-in."""
    try:
        return clean_name(name or "")
    except NameRefused:
        return EMAIL_STAND_IN
