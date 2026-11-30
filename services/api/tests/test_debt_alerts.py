"""A card's balance growing (debt_growing, owner decision November 30, 2026): the key names a
month and a card's tag only; the label is fixed and opens Debt payoff; one alert per card a
month; on by default at 09:00, with its own switch and time."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from app.db import get_session_factory
from app.jobs.alert_dispatch import dispatch_due
from app.services import push
from tests.test_notifications import FakeBrowser, member

GROWING = "Your card balance is growing. Open Qash to see a plan."


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    push.transport_override = None
    yield
    push.transport_override = None


def _put(client, items):
    return client.put("/api/alerts/schedule", json={"items": items})


def test_the_key_names_a_month_and_a_tag_only_and_the_label_is_fixed() -> None:
    client, _ = member("maya")
    due = (datetime.now(UTC) + timedelta(hours=1)).isoformat()
    key = "debt:2026-11:lekdgdiedlbpekao"
    r = _put(client, [{"due_at": due, "type": "debt_growing", "dedupe_key": key}])
    assert r.status_code == 200, r.text
    assert [(i["dedupe_key"], i["generic_label"]) for i in r.json()["items"]] == [(key, GROWING)]
    # The card's id, its last four, a name or an amount in the key is refused, never stored.
    for bad in (
        "debt:2026-11:acct-visa",
        "debt:2026-11:4242",
        "debt:2026-11:Visa",
        "debt:2026-11:lekdgdiedlbpekao:170877",
        "debt:2026-11:lekdgdiedlbpekaoq",
        "budget:2026-11:lekdgdiedlbpekao:9000",
    ):
        r = _put(client, [{"due_at": due, "type": "debt_growing", "dedupe_key": bad}])
        assert r.status_code == 422, bad
    keys = [i["dedupe_key"] for i in client.get("/api/alerts/schedule").json()["items"]]
    assert keys == [key]


def test_it_goes_once_a_month_per_card_and_opens_debt_payoff() -> None:
    client, _ = member("maya")
    browser = FakeBrowser()
    push.transport_override = browser.transport()
    assert client.post("/api/notifications/push", json=browser.subscription()).status_code == 201
    client.put(
        "/api/notifications/settings",
        json={"settings": {"quiet_start": "00:00", "quiet_end": "00:00", "daily_max": 0}},
    )
    now = datetime(2026, 11, 30, 15, 0, tzinfo=UTC)
    key = "debt:2026-11:lekdgdiedlbpekao"
    item = {"due_at": now.isoformat(), "type": "debt_growing", "dedupe_key": key}
    _put(client, [item])
    with get_session_factory()() as s:
        dispatch_due(s, now=now)
    assert browser.received == [
        {"title": "Qash", "body": GROWING, "tag": key, "url": "/bills?tab=debt"}
    ]
    # Every recompute registers it again: nothing more goes this month.
    _put(client, [item])
    with get_session_factory()() as s:
        dispatch_due(s, now=now + timedelta(hours=3))
    assert len(browser.received) == 1
    text = json.dumps(browser.received)
    assert "$" not in text and "cents" not in text and "Visa" not in text


def test_on_by_default_with_its_own_switch_and_time() -> None:
    client, _ = member("maya")
    prefs = client.get("/api/notifications/settings").json()["prefs"]
    assert prefs["debt_growing"]["enabled"] is True
    assert prefs["debt_growing"]["time_of_day"] == "09:00"
    r = client.put(
        "/api/notifications/settings",
        json={"prefs": {"debt_growing": {"enabled": False, "time_of_day": "18:30"}}},
    )
    assert r.status_code == 200, r.text
    got = r.json()["prefs"]["debt_growing"]
    assert got["enabled"] is False and got["time_of_day"] == "18:30"
