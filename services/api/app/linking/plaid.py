"""Plaid, as plain REST through `outbound_client` (docs/security/linking.md).

Only Transactions and Liabilities are requested; nothing that reads account numbers or
identity, nothing that moves money. Linking runs on Plaid's Hosted Link page, so the app never
loads Plaid's JavaScript. Provider categories, balances and account names are never stored.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date as date_cls
from decimal import ROUND_HALF_EVEN, Decimal, InvalidOperation
from typing import Any

import httpx2

from app.config import get_settings
from app.security.outbound import outbound_client

log = logging.getLogger("stackd.plaid")

HOSTS = {"sandbox": "https://sandbox.plaid.com", "production": "https://production.plaid.com"}
PRODUCTS = ["transactions"]
OPTIONAL_PRODUCTS = ["liabilities"]  # cards and loans: balance, due date, payment, rate


def investments_on() -> bool:
    """Investments (December 6, 2026) is asked for only once Plaid has approved it."""
    from app.rules_server.entitlements import load_plans

    return bool(load_plans().get("linking", {}).get("investments"))


def optional_products() -> list[str]:
    return [*OPTIONAL_PRODUCTS, *(["investments"] if investments_on() else [])]


DAYS_REQUESTED = 365  # a year of history for recurring detection and seasonal
LINK_LIFETIME_SECONDS = 1800
SYNC_PAGE_SIZE = 500  # Plaid's maximum per /transactions/sync call
SYNC_MAX_PAGES = 4  # per request; the device asks again while has_more is true
transport_override: httpx2.BaseTransport | None = None


class LinkError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class ItemAdd:
    public_token: str
    institution_name: str
    institution_id: str | None  # Plaid's id for the bank, to spot a second link to it


def configured() -> bool:
    s = get_settings()
    return bool(
        s.plaid_client_id
        and s.plaid_secret is not None
        and s.plaid_secret.get_secret_value().strip()
        and s.link_token_key is not None
        and s.link_token_key.get_secret_value().strip()
    )


def _post(path: str, body: dict[str, Any]) -> dict[str, Any]:
    s = get_settings()
    if not configured():
        raise LinkError("linking_unavailable")
    assert s.plaid_secret is not None and s.plaid_client_id is not None
    headers = {
        "PLAID-CLIENT-ID": s.plaid_client_id,
        "PLAID-SECRET": s.plaid_secret.get_secret_value(),
        "Plaid-Version": "2020-09-14",
    }
    kwargs: dict[str, Any] = {"transport": transport_override} if transport_override else {}
    try:
        with outbound_client(**kwargs) as client:
            response = client.post(f"{HOSTS[s.plaid_env]}{path}", json=body, headers=headers)
    except httpx2.HTTPError as exc:
        log.warning("plaid %s unreachable: %s", path, type(exc).__name__)
        raise LinkError("provider_unreachable") from exc
    try:
        data = response.json()
    except ValueError as exc:
        log.warning("plaid %s: HTTP %s, not JSON", path, response.status_code)
        raise LinkError("provider_error") from exc
    if not isinstance(data, dict):  # never trusted to be the shape asked for (December 6, 2026)
        log.warning("plaid %s: HTTP %s, not an object", path, response.status_code)
        raise LinkError("provider_error")
    if response.status_code >= 400:
        # Plaid's error_code is a stable identifier (e.g. ITEM_LOGIN_REQUIRED), never user data.
        # The request_id is what Plaid support asks for. Nothing else from the body is logged:
        # error messages can name the institution or echo request fields.
        log.warning(
            "plaid %s failed: HTTP %s error_type=%s error_code=%s request_id=%s",
            path,
            response.status_code,
            _ident(data.get("error_type")),
            _ident(data.get("error_code")),
            _ident(data.get("request_id")),
        )
        raise LinkError(str(data.get("error_code") or "provider_error").lower())
    return data


def _ident(value: Any) -> str:
    """An identifier from Plaid's error body, kept to safe characters and length for a log line."""
    text = str(value or "-")[:64]
    return text if all(c.isalnum() or c in "_-" for c in text) else "?"


def create_link_token(
    client_user_id: str,
    completion_redirect_uri: str,
    *,
    access_token: str | None = None,
    account_selection: bool = False,
) -> dict[str, str]:
    """A link token and the Hosted Link URL the browser is sent to. With `access_token` it is
    Plaid's update mode: the user signs in to the same bank again, no new item, no products.
    `account_selection` (update mode only) also lets them share accounts the bank added."""
    settings = get_settings()
    body: dict[str, Any] = {
        "client_name": settings.rp_name,
        "language": "en",
        "country_codes": ["US"],
        "user": {"client_user_id": client_user_id},
        "hosted_link": {
            "completion_redirect_uri": completion_redirect_uri,
            "url_lifetime_seconds": LINK_LIFETIME_SECONDS,
        },
    }
    if access_token:
        body["access_token"] = access_token
        if account_selection:
            body["update"] = {"account_selection_enabled": True}
    else:
        body["products"] = PRODUCTS
        body["optional_products"] = optional_products()
        body["transactions"] = {"days_requested": DAYS_REQUESTED}
    if settings.plaid_webhook_url:
        body["webhook"] = settings.plaid_webhook_url
    data = _post("/link/token/create", body)
    if not data.get("link_token") or not data.get("hosted_link_url"):
        raise LinkError("provider_error")
    return {"link_token": data["link_token"], "hosted_link_url": data["hosted_link_url"]}


def link_results(link_token: str) -> list[ItemAdd]:
    """What the user linked in the session; empty when they left without linking."""
    data = _post("/link/token/get", {"link_token": link_token})
    adds: list[ItemAdd] = []
    for session in _objs(data.get("link_sessions")):
        results = _obj(session.get("results"))
        for item in _objs(results.get("item_add_results")):
            token = item.get("public_token")
            if isinstance(token, str) and token:
                institution = _obj(item.get("institution"))
                name = str(institution.get("name") or "Your bank")[:120]
                ins_id = institution.get("institution_id")
                adds.append(
                    ItemAdd(
                        public_token=token,
                        institution_name=name,
                        institution_id=str(ins_id)[:40] if ins_id else None,
                    )
                )
    return adds


def update_finished(link_token: str) -> bool:
    """Whether the person went through an update-mode trip to the end. False when they never
    opened it or left it (every finished session ended in `exit`), so a prompt that trip was
    for stays (invariant 96)."""
    data = _post("/link/token/get", {"link_token": link_token})
    done = False
    for session in _objs(data.get("link_sessions")):
        results = _obj(session.get("results"))
        if session.get("on_success") or results.get("item_add_results"):
            return True
        if session.get("exit"):
            continue
        if session.get("finished_at") or results:
            done = True
    return done


def exchange(public_token: str) -> tuple[str, str]:
    data = _post("/item/public_token/exchange", {"public_token": public_token})
    if not data.get("access_token") or not data.get("item_id"):
        raise LinkError("provider_error")
    return data["access_token"], data["item_id"]


def accounts(access_token: str) -> list[dict[str, str | None]]:
    """The accounts the user shared: id, name, last four, type. Balances are dropped here."""
    data = _post("/accounts/get", {"access_token": access_token})
    return [
        {
            "account_id": str(a["account_id"]),
            "name": str(a.get("official_name") or a.get("name") or "Account")[:80],
            "mask": (str(a["mask"])[-4:] if a.get("mask") else None),
            "type": str(a.get("type") or "other"),
            "subtype": (str(a["subtype"]) if a.get("subtype") else None),
        }
        for a in _objs(data.get("accounts"))
        if a.get("account_id")
    ]


def remove_item(access_token: str) -> None:
    """Revoke the access token at Plaid. Already gone counts as done."""
    try:
        _post("/item/remove", {"access_token": access_token})
    except LinkError as exc:
        if exc.code not in ("item_not_found", "invalid_access_token"):
            raise


@dataclass
class SyncResult:
    """One pull, already reduced to what the device needs. Nothing here is stored."""

    added: list[dict[str, Any]] = field(default_factory=list)
    modified: list[dict[str, Any]] = field(default_factory=list)
    removed: list[str] = field(default_factory=list)
    balances: list[dict[str, Any]] = field(default_factory=list)
    next_cursor: str = ""
    has_more: bool = False


# What a bank sends through Plaid is data, never trusted (December 6, 2026; found by the hostile
# tests: a list item that wasn't an object crashed a request). Every reader goes through these:
# only objects, only amounts the device's engine can hold, only rates a lender could charge,
# only real dates. Anything else is left out or answered as unknown, never guessed.
MAX_SAFE_CENTS = 2**53 - 1
MAX_RATE_BPS = 40000  # 400%, the most any debt on the device may carry (bills/apr.ts)


def _obj(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _objs(value: Any) -> list[dict[str, Any]]:
    return [x for x in value if isinstance(x, dict)] if isinstance(value, list) else []


def _cents(value: Any) -> int | None:
    """Plaid amounts are JSON numbers in dollars: cents through Decimal, half-even. None for
    anything that isn't a number, or one past what the device's engine holds."""
    if isinstance(value, bool):
        return None
    try:
        cents = int((Decimal(str(value)) * 100).quantize(Decimal(1), rounding=ROUND_HALF_EVEN))
    except (InvalidOperation, ValueError, TypeError, OverflowError):
        return None
    return cents if abs(cents) <= MAX_SAFE_CENTS else None


def _txn(t: dict[str, Any]) -> dict[str, Any] | None:
    """Keep only the fields the device's rules read. Provider categories, locations, payment
    channels, counterparties and logos are dropped here (results stay deterministic)."""
    if not isinstance(t, dict):
        return None
    cents = _cents(t.get("amount"))
    date = _day(t.get("date"))
    if cents is None or not t.get("transaction_id") or not t.get("account_id") or date is None:
        return None
    return {
        "transaction_id": str(t["transaction_id"]),
        "account_id": str(t["account_id"]),
        "date": date,
        # Plaid: positive = money leaving the account (a purchase, a card charge).
        "direction": "out" if cents > 0 else "in",
        "amount_cents": abs(cents),
        "description": str(t.get("merchant_name") or t.get("name") or "")[:140],
        "pending": bool(t.get("pending")),
        "pending_transaction_id": (
            str(t["pending_transaction_id"]) if t.get("pending_transaction_id") else None
        ),
    }


def _balance(a: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(a, dict):
        return None
    balances = _obj(a.get("balances"))
    cents = _cents(balances.get("current"))
    if cents is None or not a.get("account_id"):
        return None
    return {
        "account_id": str(a["account_id"]),
        "current_cents": cents,
        "type": str(a.get("type") or "other"),
    }


def transactions_sync(access_token: str, cursor: str | None) -> SyncResult:
    """Pull changes since the device's cursor, up to SYNC_MAX_PAGES pages. If the item changed
    mid-pagination, Plaid asks us to restart from the same cursor; we do, once."""
    for attempt in range(2):
        out = SyncResult(next_cursor=cursor or "")
        try:
            for _ in range(SYNC_MAX_PAGES):
                body: dict[str, Any] = {"access_token": access_token, "count": SYNC_PAGE_SIZE}
                if out.next_cursor:
                    body["cursor"] = out.next_cursor
                data = _post("/transactions/sync", body)
                out.added += [x for x in map(_txn, _objs(data.get("added"))) if x]
                out.modified += [x for x in map(_txn, _objs(data.get("modified"))) if x]
                out.removed += [
                    str(r["transaction_id"])
                    for r in _objs(data.get("removed"))
                    if r.get("transaction_id")
                ]
                if _objs(data.get("accounts")):
                    out.balances = [x for x in map(_balance, _objs(data["accounts"])) if x]
                out.next_cursor = str(data.get("next_cursor") or out.next_cursor)
                out.has_more = bool(data.get("has_more"))
                if not out.has_more:
                    break
            return out
        except LinkError as exc:
            if exc.code == "transactions_sync_mutation_during_pagination" and attempt == 0:
                continue
            raise
    raise LinkError("provider_error")


def _bps(value: Any) -> int | None:
    """An APR percentage (24.99) to basis points (2499), half-even; None for anything that
    isn't a rate a lender could charge (below 0 or above 400%)."""
    if isinstance(value, bool):
        return None
    try:
        bps = int((Decimal(str(value)) * 100).quantize(Decimal(1), rounding=ROUND_HALF_EVEN))
    except (InvalidOperation, ValueError, TypeError, OverflowError):
        return None
    return bps if 0 <= bps <= MAX_RATE_BPS else None


def _day(value: Any) -> str | None:
    """A real calendar date as YYYY-MM-DD, else None."""
    if not isinstance(value, str):
        return None
    try:
        return date_cls.fromisoformat(value[:10]).isoformat()
    except ValueError:
        return None


def _card(c: dict[str, Any], limits: dict[str, int | None]) -> dict[str, Any] | None:
    """One credit card's statement facts. The purchase APR when the issuer lists several."""
    if not isinstance(c, dict) or not c.get("account_id"):
        return None
    aprs = _objs(c.get("aprs"))
    purchase = next((a for a in aprs if a.get("apr_type") == "purchase_apr"), None)
    chosen = purchase or (aprs[0] if aprs else None)
    return {
        "account_id": str(c["account_id"]),
        "statement_balance_cents": _cents(c.get("last_statement_balance")),
        "statement_date": _day(c.get("last_statement_issue_date")),
        "due_date": _day(c.get("next_payment_due_date")),
        "minimum_cents": _cents(c.get("minimum_payment_amount")),
        "last_payment_cents": _cents(c.get("last_payment_amount")),
        "last_payment_date": _day(c.get("last_payment_date")),
        "limit_cents": limits.get(str(c["account_id"])),
        "apr_bps": _bps(chosen.get("apr_percentage")) if chosen else None,
        "is_overdue": bool(c.get("is_overdue")),
    }


# The item has no card data (no card shared, or Liabilities not on this item): an empty answer.
NO_CARD_DATA = {"products_not_supported", "no_liability_accounts", "additional_consent_required"}


def card_details(access_token: str) -> list[dict[str, Any]]:
    """The cards half of `liabilities` (chunk 3.5)."""
    return liabilities(access_token)[0]


# Plaid's loan subtypes we name; any other loan is "other" (December 6, 2026).
LOAN_KINDS = {
    "mortgage": "mortgage",
    "home equity": "home_equity",
    "student": "student",
    "auto": "auto",
}


def _loan(
    account: dict[str, Any],
    mortgages: dict[str, dict[str, Any]],
    students: dict[str, dict[str, Any]],
) -> dict[str, Any] | None:
    """One loan account: its balance from the account, and from the issuer's liability details
    (mortgages and student loans) the rate, the payment, the next due date and the payoff date.
    An auto or other loan has no details at Plaid: only its balance, and no rate is guessed."""
    account_id = str(account.get("account_id") or "")
    if not account_id or account.get("type") != "loan":
        return None
    kind = LOAN_KINDS.get(str(account.get("subtype") or "").lower(), "other")
    m, st = mortgages.get(account_id), students.get(account_id)
    rate = None
    payment = due = payoff = None
    if m is not None:
        rate = _bps(_obj(m.get("interest_rate")).get("percentage"))
        payment = _cents(m.get("next_monthly_payment"))
        due = _day(m.get("next_payment_due_date"))
        payoff = _day(m.get("maturity_date"))
        kind = "mortgage" if kind == "other" else kind
    elif st is not None:
        rate = _bps(st.get("interest_rate_percentage"))
        payment = _cents(st.get("minimum_payment_amount"))
        due = _day(st.get("next_payment_due_date"))
        payoff = _day(st.get("expected_payoff_date"))
        kind = "student"
    return {
        "account_id": account_id,
        "name": str(account.get("official_name") or account.get("name") or "Loan")[:60],
        "mask": (str(account["mask"])[-4:] if account.get("mask") else None),
        "kind": kind,
        "balance_cents": _cents(_obj(account.get("balances")).get("current")),
        "apr_bps": rate,
        "payment_cents": payment,
        "due_date": due,
        "payoff_date": payoff,
    }


def liabilities(access_token: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """The Liabilities product in one call: (cards, loans). Cards as a card screen shows them
    (chunk 3.5); loans (mortgages, student, auto and other) as a debt does (December 6, 2026).
    Pass-through: the caller returns them to the device and keeps nothing."""
    try:
        data = _post("/liabilities/get", {"access_token": access_token})
    except LinkError as exc:
        if exc.code in NO_CARD_DATA:
            return [], []
        raise
    accounts = [a for a in _objs(data.get("accounts")) if a.get("account_id")]
    limits = {str(a["account_id"]): _cents(_obj(a.get("balances")).get("limit")) for a in accounts}
    found = _obj(data.get("liabilities"))
    cards = [x for x in (_card(c, limits) for c in _objs(found.get("credit"))) if x]

    def by_id(rows: Any) -> dict[str, dict[str, Any]]:
        return {str(r["account_id"]): r for r in _objs(rows) if r.get("account_id")}

    mortgages, students = by_id(found.get("mortgage")), by_id(found.get("student"))
    loans = [x for x in (_loan(a, mortgages, students) for a in accounts) if x]
    return cards, loans


def webhook_key(key_id: str) -> dict[str, Any]:
    """The public JWK Plaid signs webhooks with (ES256), by its key id."""
    data = _post("/webhook_verification_key/get", {"key_id": key_id})
    key = data.get("key") or {}
    if key.get("kty") != "EC" or key.get("crv") != "P-256" or not key.get("x") or not key.get("y"):
        raise LinkError("provider_error")
    return key


# Plaid's investment subtypes kept for retirement; the rest are investments (December 6, 2026).
RETIREMENT = {
    "401a",
    "401k",
    "403b",
    "457b",
    "ira",
    "roth",
    "roth 401k",
    "sep ira",
    "simple ira",
    "keogh",
    "pension",
    "retirement",
    "sarsep",
    "thrift savings plan",
    "profit sharing plan",
    "non-taxable brokerage account",
}
NO_INVESTMENT_DATA = {
    "products_not_supported",
    "no_investment_accounts",
    "additional_consent_required",
    "product_not_enabled",
    "invalid_product",
}


def investments(access_token: str) -> list[dict[str, Any]]:
    """Each investment account's name, last four, kind (retirement or investments) and current
    value, for Net worth (December 6, 2026). Holdings are not passed on: a balance is what the
    app shows. Pass-through: the caller keeps nothing. Empty while Investments is off."""
    if not investments_on():
        return []
    try:
        data = _post("/investments/holdings/get", {"access_token": access_token})
    except LinkError as exc:
        if exc.code in NO_INVESTMENT_DATA:
            return []
        raise
    out = []
    for a in _objs(data.get("accounts")):
        if a.get("type") != "investment" or not a.get("account_id"):
            continue
        subtype = str(a.get("subtype") or "").lower()
        out.append(
            {
                "account_id": str(a["account_id"]),
                "name": str(a.get("official_name") or a.get("name") or "Investments")[:60],
                "mask": (str(a["mask"])[-4:] if a.get("mask") else None),
                "kind": "retirement" if subtype in RETIREMENT else "investments",
                "balance_cents": _cents(_obj(a.get("balances")).get("current")),
            }
        )
    return out
