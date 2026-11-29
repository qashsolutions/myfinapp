"""The e2e stack's API with Plaid faked (`e2e/start-api.sh`, never production).

The Playwright journeys run on every pull request with no network to Plaid and no Plaid keys,
so the bank-linking journey (apps/web/e2e/linking.spec.ts) runs the real app and API against
`tests/plaid_fake.FakePlaid`, as the API's own linking tests do:

- Linking is switched on with made-up credentials and a fresh vault key, set here before the
  settings load, so even a machine whose .env holds real sandbox keys never reaches Plaid.
- Hosted Link is a page on `hosted.plaid.example` that the journey answers itself; every link
  session links "First Platypus Bank" (Plaid's sandbox bank) with a checking account and a card.
- Each new item's first sync brings three transactions dated today, and its card details are
  due in ten days, so the journey passes on any date.
- `POST /__e2e/plaid/login_required` makes the bank ask for a sign-in again, as Plaid's
  ITEM_LOGIN_REQUIRED does; signing in again through update mode clears it.
- `POST /__e2e/plaid/new_accounts` opens a rewards card at the newest linked bank and sends
  Plaid's signed NEW_ACCOUNTS_AVAILABLE webhook through the real webhook route (invariant 96).

Run as `uv run uvicorn tests.e2e_app:app`.
"""

from __future__ import annotations

import json
import os
from datetime import date, timedelta
from urllib.parse import quote

import httpx2
from cryptography.fernet import Fernet

os.environ["STACKD_PLAID_CLIENT_ID"] = "e2e-client"
os.environ["STACKD_PLAID_SECRET"] = "e2e-secret-not-a-real-key"
os.environ["STACKD_PLAID_ENV"] = "sandbox"
os.environ["STACKD_LINK_TOKEN_KEY"] = Fernet.generate_key().decode()
os.environ.pop("STACKD_PLAID_WEBHOOK_URL", None)

from app.linking import plaid  # noqa: E402 - after the settings above
from app.main import create_app  # noqa: E402
from tests.e2e_persona import Persona  # noqa: E402
from tests.plaid_fake import FakePlaid  # noqa: E402

BANK = "First Platypus Bank"


class E2EPlaid(FakePlaid):
    # The timeline evaluation's made-up person (tests/e2e_persona.py) and the day Plaid is at;
    # None for the everyday journeys.
    persona: Persona | None = None
    as_of: date | None = None

    def _persona_answer(self, path: str, body: dict) -> httpx2.Response | None:
        p, as_of = self.persona, self.as_of
        if p is None or as_of is None:
            return None
        if path == "/transactions/sync":
            # The cursor is how many of the person's rows were sent; new days append after.
            rows = p.served(as_of)
            start = int(body.get("cursor") or 0)
            page = rows[start : start + int(body.get("count") or 500)]
            end = start + len(page)
            return httpx2.Response(
                200,
                json={
                    "added": page,
                    "modified": [],
                    "removed": [],
                    "accounts": p.balances(as_of),
                    "next_cursor": str(end),
                    "has_more": end < len(rows),
                    "request_id": "r",
                },
            )
        if path == "/liabilities/get":
            return httpx2.Response(200, json=p.liabilities(as_of))
        return None

    def transport(self) -> httpx2.MockTransport:
        inner = super().transport()

        def handle(request: httpx2.Request) -> httpx2.Response:
            body = json.loads(request.content or b"{}")
            path = request.url.path
            if (answer := self._persona_answer(path, body)) is not None:
                return answer
            if path == "/liabilities/get":
                return httpx2.Response(200, json=_liabilities())
            response = inner.handle_request(request)
            data = json.loads(response.read() or b"{}")
            if path == "/link/token/create":
                token = data["link_token"]
                if "access_token" in body:
                    self.sync_error = None  # update mode: the person signs in at the bank again
                else:
                    self.link(token, BANK)
                back = body["hosted_link"]["completion_redirect_uri"]
                data["hosted_link_url"] = (
                    f"https://hosted.plaid.example/link/{token}?return={quote(back, safe='')}"
                )
                return httpx2.Response(200, json=data)
            if path == "/item/public_token/exchange" and self.persona is None:
                self.queue_sync(data["access_token"], _first_page())
            return httpx2.Response(response.status_code, json=data)

        return httpx2.MockTransport(handle)


def _first_page() -> dict:
    today = date.today().isoformat()
    txn = {"account_id": "acc-chk", "date": today, "pending": False}
    return {
        "added": [
            {**txn, "transaction_id": "e2e-1", "amount": 23.40, "name": "PLATYPUS COFFEE"},
            {**txn, "transaction_id": "e2e-2", "amount": 61.12, "name": "RIVERSIDE GROCERY"},
            {**txn, "transaction_id": "e2e-3", "amount": -1800.00, "name": "ACME PAYROLL"},
        ],
        "accounts": [
            {"account_id": "acc-chk", "type": "depository", "balances": {"current": 2400}},
            {"account_id": "acc-cc", "type": "credit", "balances": {"current": 410}},
        ],
    }


def _liabilities() -> dict:
    today = date.today()
    return {
        "accounts": [
            {"account_id": "acc-cc", "balances": {"current": 410, "limit": 2000}, "type": "credit"}
        ],
        "liabilities": {
            "credit": [
                {
                    "account_id": "acc-cc",
                    "aprs": [{"apr_type": "purchase_apr", "apr_percentage": 24.99}],
                    "is_overdue": False,
                    "last_payment_amount": 168.37,
                    "last_payment_date": (today - timedelta(days=20)).isoformat(),
                    "last_statement_issue_date": (today - timedelta(days=12)).isoformat(),
                    "last_statement_balance": 412.00,
                    "minimum_payment_amount": 25,
                    "next_payment_due_date": (today + timedelta(days=10)).isoformat(),
                }
            ],
            "mortgage": None,
            "student": None,
        },
    }


fake = E2EPlaid()
plaid.transport_override = fake.transport()
app = create_app()


NEW_CARD = {
    "account_id": "acc-new",
    "name": "Plaid Rewards Card",
    "mask": "4444",
    "type": "credit",
    "subtype": "credit card",
    "balances": {"current": 0, "limit": 5000},
}


@app.post("/__e2e/plaid/new_accounts", include_in_schema=False)
def _new_accounts() -> dict:
    from fastapi.testclient import TestClient
    from sqlalchemy import select

    from app.db import get_session_factory
    from app.models.linking import BankConnection
    from tests.test_linking_sync import sign

    with get_session_factory()() as db:
        item_id = db.scalar(
            select(BankConnection.item_id).order_by(BankConnection.created_at.desc()).limit(1)
        )
    fake.extra_accounts = [NEW_CARD]
    body = json.dumps(
        {"webhook_type": "ITEM", "webhook_code": "NEW_ACCOUNTS_AVAILABLE", "item_id": item_id}
    ).encode()
    r = TestClient(app).post(
        "/api/webhooks/plaid", content=body, headers={"Plaid-Verification": sign(fake, body)}
    )
    return {"outcome": r.json().get("outcome")}


@app.post("/__e2e/plaid/login_required", include_in_schema=False)
def _login_required() -> dict:
    fake.sync_error = "ITEM_LOGIN_REQUIRED"
    return {"ok": True}


@app.post("/__e2e/persona", include_in_schema=False)
def _persona(body: dict) -> dict:
    """The timeline evaluation: a made-up person whose bank history Plaid serves as of a day.
    `{"link_day": "YYYY-MM-DD"}` starts them (history from a year before); `{"as_of": …}` moves
    the day Plaid is at."""
    if "link_day" in body:
        fake.persona = Persona(date.fromisoformat(body["link_day"])).build()
        fake.as_of = date.fromisoformat(body["link_day"])
    if "as_of" in body:
        fake.as_of = date.fromisoformat(body["as_of"])
    p = fake.persona
    return {"rows": len(p.served(fake.as_of)) if p and fake.as_of else 0}


@app.post("/__e2e/grant", include_in_schema=False)
def _grant(body: dict) -> dict:
    """A paid plan for an e2e account, as Stripe would leave it (no Stripe here)."""
    from sqlalchemy import select

    from app.db import get_session_factory
    from app.models.user import User
    from tests.billing_helpers import grant_plan

    with get_session_factory()() as db:
        user_id = db.scalar(select(User.id).where(User.email == body["email"]))
    grant_plan(str(user_id), body.get("plan", "connected"), interval="monthly")
    return {"ok": True}
