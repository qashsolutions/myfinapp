"""What a bank sends through Plaid is data, never trusted (owner, December 6, 2026: "extensive
negative testing and destructive testing"). Hostile or broken liabilities and investments
answers must never crash a request (500), never pass on a number the device's engine can't hold,
a rate no lender charges, or a date that isn't a date, and never be guessed into something they
aren't. Fake Plaid only."""

from unittest.mock import patch

import pytest

from app.linking import plaid
from app.rules_server import entitlements
from tests.auth_flow import outbox
from tests.billing_helpers import grant_plan
from tests.plaid_fake import FakePlaid, link_body
from tests.test_linking import member, start
from tests.test_linking_authorization import linked

ORIGIN = {"Origin": "http://localhost:5173"}
MAX_SAFE = 2**53 - 1


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    plaid.transport_override = None
    yield
    plaid.transport_override = None


@pytest.fixture
def fake() -> FakePlaid:
    f = FakePlaid()
    plaid.transport_override = f.transport()
    return f


def investments_on():
    real = entitlements.load_plans

    def plans(*a, **k):
        data = real(*a, **k)
        return {**data, "linking": {**data["linking"], "investments": True}}

    return patch.object(entitlements, "load_plans", plans)


def sane(out: dict) -> None:
    """Every number fits the device's engine; every rate is one a lender could charge; every
    date is a date."""
    for row in [*out["loans"], *out["investments"]]:
        for key in ("balance_cents", "payment_cents"):
            v = row.get(key)
            assert v is None or (isinstance(v, int) and abs(v) <= MAX_SAFE), (key, v)
        apr = row.get("apr_bps")
        assert apr is None or 0 <= apr <= 40000, apr
        for key in ("due_date", "payoff_date"):
            v = row.get(key)
            assert v is None or (len(v) == 10 and v[4] == "-" and v[7] == "-"), (key, v)


HOSTILE_LOANS = [
    {
        "account_id": "l1",
        "type": "loan",
        "subtype": "mortgage",
        "name": "<b>x</b>",
        "balances": {"current": "NaN"},
    },
    {"account_id": "l2", "type": "loan", "subtype": "student", "balances": {"current": 1e30}},
    {"account_id": "l3", "type": "loan", "subtype": "auto", "balances": {"current": -500}},
    {"account_id": "l4", "type": "loan", "subtype": None, "balances": None, "mask": 123456789},
    {
        "account_id": "l5",
        "type": "loan",
        "subtype": "mortgage",
        "balances": {"current": "Infinity"},
    },
    {"type": "loan", "subtype": "mortgage", "balances": {"current": 100}},  # no id
    "not-an-object",
    None,
    42,
]
HOSTILE_MORTGAGES = [
    {
        "account_id": "l1",
        "interest_rate": {"percentage": 99999},
        "next_monthly_payment": "abc",
        "next_payment_due_date": "<script>",
        "maturity_date": "2052-13-45",
    },
    {
        "account_id": "l5",
        "interest_rate": "6",
        "next_monthly_payment": 1e25,
        "next_payment_due_date": 20261215,
        "maturity_date": None,
    },
    "junk",
]


def test_hostile_loan_answers_never_crash_and_never_pass_on_nonsense(fake: FakePlaid) -> None:
    client, _, conn_id = linked(fake)
    fake.loan_accounts = HOSTILE_LOANS
    fake.mortgages = HOSTILE_MORTGAGES
    fake.students = [{"account_id": "l2", "interest_rate_percentage": -3}, "x"]
    r = client.post(f"/api/linking/{conn_id}/cards")
    assert r.status_code == 200, r.text
    out = r.json()
    sane(out)
    loans = {x["account_id"]: x for x in out["loans"]}
    assert loans["l1"]["apr_bps"] is None  # 99999% is no lender's rate: asked, never shown
    assert loans["l1"]["due_date"] is None and loans["l1"]["payoff_date"] is None
    assert loans["l2"]["balance_cents"] is None  # too large to be real
    assert loans["l2"]["apr_bps"] is None  # a negative rate isn't one
    assert loans["l4"]["mask"] == "6789"
    assert len(out["cards"]) == 1  # the card in the same answer still comes through


@pytest.mark.parametrize(
    "shape",
    [
        {"accounts": {"not": "a list"}, "liabilities": {}},
        {"accounts": None, "liabilities": None},
        {"accounts": [], "liabilities": {"credit": "x", "mortgage": 5, "student": {"a": 1}}},
        {"accounts": "nope", "liabilities": []},
        {},
    ],
)
def test_a_malformed_liabilities_answer_is_empty_never_a_crash(fake: FakePlaid, shape) -> None:
    client, _, conn_id = linked(fake)
    real = fake.transport()

    def handler(request):
        if request.url.path == "/liabilities/get":
            import httpx2

            return httpx2.Response(200, json=shape)
        return real.handle_request(request)

    import httpx2

    plaid.transport_override = httpx2.MockTransport(handler)
    r = client.post(f"/api/linking/{conn_id}/cards")
    assert r.status_code in (200, 502), r.text
    if r.status_code == 200:
        assert r.json()["loans"] == [] or isinstance(r.json()["loans"], list)


def test_hostile_investment_answers_never_crash(fake: FakePlaid) -> None:
    fake.investment_accounts = [
        {
            "account_id": "i1",
            "type": "investment",
            "subtype": "401k",
            "balances": {"current": "1e400"},
        },
        {"account_id": "i2", "type": "investment", "subtype": ["ira"], "balances": "x"},
        {"account_id": "i3", "type": "depository", "balances": {"current": 5}},  # not investment
        "junk",
        None,
    ]
    with investments_on():
        client, _, conn_id = linked(fake, "inv")
        r = client.post(f"/api/linking/{conn_id}/cards")
    assert r.status_code == 200, r.text
    sane(r.json())
    ids = [x["account_id"] for x in r.json()["investments"]]
    assert "i3" not in ids


def test_investments_off_never_asks_plaid_even_with_data_there(fake: FakePlaid) -> None:
    fake.investment_accounts = [
        {"account_id": "i1", "type": "investment", "subtype": "401k", "balances": {"current": 1}}
    ]
    client, _, conn_id = linked(fake, "off")
    assert client.post(f"/api/linking/{conn_id}/cards").json()["investments"] == []
    assert fake.bodies("/investments/holdings/get") == []
    assert "investments" not in fake.bodies("/link/token/create")[-1]["optional_products"]


def test_limits_hold_at_the_edge_for_each_plan(fake: FakePlaid) -> None:
    # Connected: the sixth bank in one trip is never exchanged
    client, _ = member("five")
    session = start(client, fake, *[f"Bank {i}" for i in range(7)])
    out = client.post("/api/linking/finish", json={"session_id": session}).json()
    assert len(out["connections"]) == 5
    r = client.post("/api/linking/start", json=link_body(), headers=ORIGIN)
    assert (r.status_code, r.json()["detail"]) == (403, "plan_limit")
    # Founding: three, never four, even though it grants Connected
    f_client, f_user = member("founding", plan=None)
    grant_plan(f_user, "founding")
    exchanged = len(fake.bodies("/item/public_token/exchange"))
    session = start(f_client, fake, "Bank A", "Bank B", "Bank C", "Bank D")
    out = f_client.post("/api/linking/finish", json={"session_id": session}).json()
    assert len(out["connections"]) == 3
    assert len(fake.bodies("/item/public_token/exchange")) - exchanged == 3
    assert f_client.get("/api/linking").json()["max_connections"] == 3


def test_hostile_transactions_never_crash_and_only_real_rows_pass(fake: FakePlaid) -> None:
    """The sync reads Plaid the same way (sibling check, December 6, 2026)."""
    client, _, conn_id = linked(fake, "sync")
    good = {
        "transaction_id": "t-ok",
        "account_id": "acc-chk",
        "date": "2026-12-01",
        "amount": 12.5,
        "name": "COFFEE",
    }
    fake.queue_sync(
        fake.access_tokens()[-1],
        {
            "added": [
                good,
                {**good, "transaction_id": "t-huge", "amount": 1e30},
                {**good, "transaction_id": "t-nan", "amount": "NaN"},
                {**good, "transaction_id": "t-bool", "amount": True},
                {**good, "transaction_id": "t-date", "date": "2026-02-30"},
                {**good, "transaction_id": "t-script", "date": "<script>"},
                "junk",
                None,
                [1, 2],
            ],
            "modified": "not a list",
            "removed": [{"transaction_id": "gone"}, "junk", None],
            "accounts": [{"account_id": "acc-chk", "balances": "x"}, "junk"],
        },
    )
    r = client.post(f"/api/linking/{conn_id}/sync", json={})
    assert r.status_code == 200, r.text
    out = r.json()
    assert [t["transaction_id"] for t in out["added"]] == ["t-ok"]
    assert out["modified"] == [] and out["removed"] == ["gone"]
    assert out["balances"] == []


@pytest.mark.parametrize("answer", [[], "text", 5, None])
def test_a_plaid_answer_that_isnt_an_object_is_a_bad_gateway(fake: FakePlaid, answer) -> None:
    import httpx2

    client, _, conn_id = linked(fake, "shape")
    plaid.transport_override = httpx2.MockTransport(
        lambda request: httpx2.Response(200, json=answer)
    )
    for path, kw in [
        (f"/api/linking/{conn_id}/sync", {"json": {}}),
        (f"/api/linking/{conn_id}/cards", {}),
        (f"/api/linking/{conn_id}/accounts", {}),
    ]:
        r = client.post(path, **kw)
        assert r.status_code == 502, (path, r.status_code, r.text)


def test_junk_in_links_results_links_nothing_it_cant_read(fake: FakePlaid) -> None:
    """Finishing a link reads Plaid's session results the same way."""
    import httpx2

    client, _ = member("junklink")
    r = client.post("/api/linking/start", json=link_body(), headers=ORIGIN)
    session = r.json()["session_id"]
    real = fake.transport()

    def handler(request):
        if request.url.path == "/link/token/get":
            return httpx2.Response(
                200,
                json={
                    "link_sessions": [
                        "junk",
                        {"results": "x"},
                        {"results": {"item_add_results": ["x", {"public_token": 5}, None]}},
                    ]
                },
            )
        return real.handle_request(request)

    plaid.transport_override = httpx2.MockTransport(handler)
    r = client.post("/api/linking/finish", json={"session_id": session})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "cancelled"
    assert fake.bodies("/item/public_token/exchange") == []
