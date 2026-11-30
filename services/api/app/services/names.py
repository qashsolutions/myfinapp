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
    if not any(unicodedata.category(ch)[0] in "LN" for ch in name):
        raise NameRefused("no_letter")
    return name


def for_email(name: str | None) -> str:
    """A name safe to put in an email's words: itself when it passes the rule, else a stand-in."""
    try:
        return clean_name(name or "")
    except NameRefused:
        return EMAIL_STAND_IN
