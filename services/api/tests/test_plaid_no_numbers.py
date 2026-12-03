"""What the website says about Connected (owner, December 3, 2026): "Your device gets only the
last 4 digits. We never keep account numbers or transactions." Plaid's answers can carry more
(a longer mask, a loan's full account number on /liabilities/get); the client passes on only the
fields it names, so no account number ever reaches the device."""

import json

from app.linking import plaid

FULL = "123456789012"


def _fake(answers):
    def post(path, body):  # noqa: ARG001
        return answers[path]

    return post


def test_only_the_last_four_digits_and_no_account_numbers(monkeypatch):
    monkeypatch.setattr(
        plaid,
        "_post",
        _fake(
            {
                "/accounts/get": {
                    "accounts": [
                        {
                            "account_id": "a1",
                            "name": "Checking",
                            "mask": FULL,
                            "type": "depository",
                            "account_number": FULL,
                        }
                    ]
                },
                "/liabilities/get": {
                    "accounts": [{"account_id": "c1", "balances": {"limit": 1000}}],
                    "liabilities": {
                        "credit": [
                            {
                                "account_id": "c1",
                                "account_number": FULL,
                                "last_statement_balance": 10,
                            }
                        ],
                        "student": [{"account_id": "s1", "account_number": FULL}],
                        "mortgage": [{"account_id": "m1", "account_number": FULL}],
                    },
                },
            }
        ),
    )
    shared = plaid.accounts("token")
    cards = plaid.card_details("token")
    assert shared[0]["mask"] == "9012"
    sent = json.dumps([shared, cards])
    assert FULL not in sent
    assert "account_number" not in sent
