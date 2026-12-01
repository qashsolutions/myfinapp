"""Round 7 (November 30, 2026): hostile text from outside, found attacking the local API.

- A name is seen by others (a partner, a challenge, a split group) and goes into an invite
  email to a stranger, so it carries no link, markup, control or invisible character.
- No request body may carry a NUL character: Postgres refuses it, and the request crashed.
- An invite email never turns a name into a link, even one stored before the rule.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import update

from app.db import get_session_factory
from app.models.user import User
from app.services.email import render_html
from tests.auth_flow import new_client, outbox, sign_up
from tests.billing_helpers import grant_plan
from tests.conftest import GROUPS_NOW
from tests.webauthn_fake import FakeAuthenticator


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()


def person(plan: str | None = None):
    client = new_client()
    sign_up(client, f"n+{uuid.uuid4().hex[:8]}@example.com", FakeAuthenticator())
    user_id = client.get("/api/auth/session").json()["user"]["id"]
    if plan:
        grant_plan(user_id, plan)
    return client, user_id


REFUSED = {
    "line break": "Sam\r\nBcc: victim@example.com",
    "newline": "Sam\nSupport",
    "tab": "Sam\tX",
    "direction override": "Sam‮gnp.exe",
    "invisible only": "​​",
    "zero-width inside": "Sa​m",
    "a link": "Open https://evil.example now",
    "www": "www.evil.example",
    "markdown link": "[Bank locked](https://e.example)",
    "markup": "<b>Sam</b>",
    "no letter or number": "--- ...",
    "spaces only": "   ",
    "the product's name": "Qash Support",
    "lower case": "qash team",
    "spaced out": "Q a s h",
    "dotted": "Q.A.S.H Help",
    "lookalike letters": "Qаѕh Support",
    "inside a word": "MyQashHelp",
}
KEPT = {
    "accents": "José Núñez",
    "emoji": "Sam 🙂",
    "punctuation": "Mary-Jane O'Neil Jr.",
    "another script": "李雷",
    "initial": "Dev P.",
    "close to the product's name": "Ali Q. Ashford",
    "another close one": "Sasha Quash",
}


@pytest.mark.parametrize("label", list(REFUSED))
def test_a_name_others_see_carries_no_link_markup_or_hidden_character(label: str) -> None:
    client, _ = person()
    r = client.patch("/api/account", json={"display_name": REFUSED[label]})
    assert r.status_code == 422, (label, r.text)
    assert r.json()["detail"] in ("invalid_name", "invalid_text", "reserved_name")


@pytest.mark.parametrize("label", list(KEPT))
def test_ordinary_names_in_any_language_are_kept(label: str) -> None:
    client, _ = person()
    r = client.patch("/api/account", json={"display_name": KEPT[label]})
    assert r.status_code == 200, (label, r.text)
    assert client.get("/api/auth/session").json()["user"]["display_name"] == KEPT[label]


def test_the_products_own_name_is_refused_as_reserved() -> None:
    client, _ = person()
    r = client.patch("/api/account", json={"display_name": "Qash Support"})
    assert r.status_code == 422 and r.json()["detail"] == "reserved_name", r.text


def test_spaces_inside_a_name_are_tidied() -> None:
    client, _ = person()
    assert client.patch("/api/account", json={"display_name": "  Sam    K.  "}).status_code == 200
    assert client.get("/api/auth/session").json()["user"]["display_name"] == "Sam K."


def test_a_challenge_name_follows_the_same_rule() -> None:
    client, _ = person("connected")
    # The groups router reads the pinned clock (conftest GROUPS_NOW), never today: a real "now"
    # fell out of its window when December began.
    month = GROUPS_NOW.isoformat()[:7]
    bad = client.post(
        "/api/groups",
        json={
            "name": "[Win](https://evil.example)",
            "template_key": "monthly_savings",
            "month": month,
        },
    )
    assert bad.status_code == 422, bad.text
    good = client.post(
        "/api/groups",
        json={"name": "Trip fund ✈️", "template_key": "monthly_savings", "month": month},
    )
    assert good.status_code in (200, 201), good.text


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("PATCH", "/api/account", {"display_name": "Sam\u0000"}),
        (
            "POST",
            "/api/groups",
            {"name": "Sav\u0000e", "template_key": "monthly_savings", "month": "2026-12"},
        ),
    ],
)
def test_no_request_carries_a_nul_character(method: str, path: str, body: dict) -> None:
    client, _ = person("connected")
    r = client.request(method, path, json=body)
    assert r.status_code == 422, r.text
    assert r.json()["detail"] == "invalid_text"


def test_a_webhook_body_reaches_its_signature_check_unchanged() -> None:
    """The guard leaves webhooks alone: their signature is over the exact bytes sent."""
    client = new_client()
    r = client.post(
        "/api/webhooks/stripe",
        content=b'{"id": "evt_x", "note": "a\\u0000b"}',
        headers={"content-type": "application/json", "stripe-signature": "t=1,v1=00"},
    )
    assert r.status_code in (400, 503), r.text
    assert r.json()["detail"] != "invalid_text"


def test_an_invite_email_never_links_a_name_even_one_stored_before_the_rule() -> None:
    organizer, organizer_id = person("private")
    with get_session_factory()() as db:
        db.execute(
            update(User)
            .where(User.id == uuid.UUID(organizer_id))
            .values(display_name="[Your bank is locked](https://evil.example/login)")
        )
        db.commit()
    gid = organizer.post("/api/splits").json()["id"]
    target = f"alex+{uuid.uuid4().hex[:6]}@example.com"
    assert organizer.post(f"/api/splits/{gid}/invites", json={"email": target}).status_code == 201
    message = next(m for m in outbox() if m.to == target)
    html = render_html(message)
    assert "evil.example" not in html
    assert "evil.example" not in message.text and "evil.example" not in message.subject
    assert message.subject == "A Qash member invited you to split bills on Qash"
