"""A made-up person's bank and card, six years of it, for the timeline evaluation (November 29,
2026; owner: "how the screens will look on day 1, 15, 30 and every month until year 5").

Deterministic from a seed, so every run sees the same life. One year of history before the
link day (Plaid's first sync) and five years after. Checking: pay every two weeks with a raise
each January, rent on the 1st with a rise each August, a car loan for four years and a student
loan, power that follows the seasons, phone and
internet, subscriptions that rise, start and stop, a yearly insurance bill, a tax refund each
spring, a car repair in month 14, and the card paid in full each month. Card: groceries, dining,
gas, shopping, a heavier December. Amounts follow Plaid's sign: positive leaves the account.
"""

from __future__ import annotations

import random
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

CHECKING = "acc-chk"
CARD = "acc-cc"
CARD_LIMIT = 6000.0
APR = 24.99


def _add_months(d: date, n: int) -> date:
    y, m = divmod(d.month - 1 + n, 12)
    year, month = d.year + y, m + 1
    last = (date(year + (month == 12), month % 12 + 1, 1) - timedelta(days=1)).day
    return date(year, month, min(d.day, last))


@dataclass
class Persona:
    link_day: date
    seed: int = 7
    txns: list[dict[str, Any]] = field(default_factory=list)  # sorted by (date, id)
    statements: list[dict[str, Any]] = field(default_factory=list)

    @property
    def start(self) -> date:
        return self.link_day - timedelta(days=365)

    @property
    def end(self) -> date:
        return _add_months(self.link_day, 61)

    def build(self) -> Persona:
        rng = random.Random(self.seed)
        out: list[dict[str, Any]] = []
        n = 0

        def add(day: date, account: str, amount: float, name: str) -> None:
            nonlocal n
            if not (self.start <= day <= self.end):
                return
            n += 1
            out.append(
                {
                    "transaction_id": f"p-{n:06d}",
                    "account_id": account,
                    "date": day.isoformat(),
                    "amount": round(amount, 2),
                    "name": name,
                    "pending": False,
                }
            )

        years_in = lambda d: (d - self.start).days // 365  # noqa: E731

        # Pay every other Friday, a 3% raise each January.
        day = self.start + timedelta(days=(4 - self.start.weekday()) % 7)
        while day <= self.end:
            raises = sum(1 for y in range(self.start.year + 1, day.year + 1))
            add(day, CHECKING, -round(1850 * (1.03**raises), 2), "ACME CORP PAYROLL")
            day += timedelta(days=14)

        month = date(self.start.year, self.start.month, 1)
        while month <= self.end:
            m_index = (month.year - self.start.year) * 12 + month.month - self.start.month
            # A 4% rise each August 1st since the start.
            rent_rises = sum(
                1
                for y in range(self.start.year, month.year + 1)
                if self.start < date(y, 8, 1) <= month
            )
            add(month, CHECKING, round(1400 * (1.04**rent_rises), 2), "OAK STREET APTS RENT")
            season = {12: 1.6, 1: 1.7, 2: 1.5, 6: 1.3, 7: 1.6, 8: 1.5}.get(month.month, 1.0)
            add(
                month + timedelta(days=14),
                CHECKING,
                round(68 * season + rng.uniform(-6, 6), 2),
                "CITY POWER & LIGHT",
            )
            add(
                month + timedelta(days=9),
                CHECKING,
                65.0 if years_in(month) < 3 else 70.0,
                "FASTNET INTERNET",
            )
            add(month + timedelta(days=19), CHECKING, 45.0, "BRIGHT MOBILE")
            # A car loan for the first four years, a student loan throughout.
            if m_index < 48:
                add(month + timedelta(days=17), CHECKING, 418.0, "CARMAX AUTO FINANCE")
            add(month + timedelta(days=24), CHECKING, 286.0, "NAVIENT STUDENT LOAN")
            # Savings move out each month to another bank (not linked): a transfer, not spending.
            add(
                month + timedelta(days=15),
                CHECKING,
                400.0 if years_in(month) < 4 else 800.0,
                "TRANSFER TO SAVINGS 9876",
            )
            # Subscriptions, in months from the start (12 = the link month): Netflix rises in
            # month 20, Spotify in 32; the gym ends after 38; a second video service starts in
            # 42 (two of a kind).
            add(
                month + timedelta(days=2), CHECKING, 15.49 if m_index < 20 else 17.99, "NETFLIX.COM"
            )
            add(
                month + timedelta(days=4), CHECKING, 10.99 if m_index < 32 else 11.99, "SPOTIFY USA"
            )
            add(month + timedelta(days=6), CHECKING, 2.99, "APPLE.COM/BILL ICLOUD")
            if m_index <= 38:
                add(month + timedelta(days=11), CHECKING, 35.0, "IRONWORKS GYM")
            if m_index >= 42:
                add(month + timedelta(days=16), CHECKING, 13.99, "DISNEY PLUS")
            if month.month == 3:
                add(month + timedelta(days=21), CHECKING, 139.0, "AMAZON PRIME MEMBERSHIP")
            if month.month == 5:
                add(
                    month + timedelta(days=12),
                    CHECKING,
                    round(1180 * (1.05 ** years_in(month)), 2),
                    "SAFEDRIVE AUTO INSURANCE",
                )
            if month.month == 4:
                add(
                    month + timedelta(days=17),
                    CHECKING,
                    -round(rng.uniform(900, 1500), 2),
                    "IRS TREAS 310 TAX REF",
                )
            if m_index == 26:
                add(month + timedelta(days=7), CHECKING, 940.0, "MIDTOWN AUTO REPAIR")
            # Card: weekly groceries and gas, dining two or three times a week, some shopping.
            for week in range(5):
                d = month + timedelta(days=week * 7 + 1)
                if d.month != month.month:
                    continue
                add(d, CARD, round(rng.uniform(70, 135), 2), "RIVERSIDE GROCERY")
                add(d + timedelta(days=2), CARD, round(rng.uniform(32, 55), 2), "SHELL OIL")
                for k in range(rng.choice((2, 2, 3))):
                    add(
                        d + timedelta(days=3 + k),
                        CARD,
                        round(rng.uniform(14, 58), 2),
                        rng.choice(
                            ("PLATYPUS COFFEE", "LUIGI'S TRATTORIA", "TACO NORTE", "SUSHI KAN")
                        ),
                    )
            for _ in range(rng.choice((1, 2, 2, 3))):
                add(
                    month + timedelta(days=rng.randrange(0, 27)),
                    CARD,
                    round(rng.uniform(25, 180), 2),
                    rng.choice(("TARGET", "AMAZON MKTPLACE", "HOME DEPOT", "BOOKNOOK")),
                )
            if month.month == 12:
                for _ in range(4):
                    add(
                        month + timedelta(days=rng.randrange(1, 23)),
                        CARD,
                        round(rng.uniform(80, 220), 2),
                        "AMAZON MKTPLACE",
                    )
            month = _add_months(month, 1)

        out.sort(key=lambda t: (t["date"], t["transaction_id"]))
        # The card is billed on the 1st and paid in full from checking on the 22nd.
        self.statements = []
        month = _add_months(date(self.start.year, self.start.month, 1), 1)
        while month <= self.end:
            prev = _add_months(month, -1)
            spent = sum(
                t["amount"]
                for t in out
                if t["account_id"] == CARD
                and t["amount"] > 0  # charges only: a payment is not spending
                and prev.isoformat() <= t["date"] < month.isoformat()
            )
            statement = {
                "date": month,
                "balance": round(spent, 2),
                "due": month + timedelta(days=24),
            }
            self.statements.append(statement)
            paid_on = month + timedelta(days=21)
            if self.start <= paid_on <= self.end:
                n += 1
                out.append(
                    {
                        "transaction_id": f"p-{n:06d}",
                        "account_id": CHECKING,
                        "date": paid_on.isoformat(),
                        "amount": statement["balance"],
                        "name": "PAYMENT TO CARD 3333",
                        "pending": False,
                    }
                )
                n += 1
                out.append(
                    {
                        "transaction_id": f"p-{n:06d}",
                        "account_id": CARD,
                        "date": paid_on.isoformat(),
                        "amount": -statement["balance"],
                        "name": "PAYMENT THANK YOU",
                        "pending": False,
                    }
                )
            month = _add_months(month, 1)
        out.sort(key=lambda t: (t["date"], t["transaction_id"]))
        self.txns = out
        return self

    def served(self, as_of: date) -> list[dict[str, Any]]:
        """Everything Plaid would have by `as_of`: from a year before the link day."""
        last = as_of.isoformat()
        return [t for t in self.txns if t["date"] <= last]

    def balances(self, as_of: date) -> list[dict[str, Any]]:
        rows = self.served(as_of)
        checking = 1800.0 - sum(t["amount"] for t in rows if t["account_id"] == CHECKING)
        card = sum(t["amount"] for t in rows if t["account_id"] == CARD)
        return [
            {
                "account_id": CHECKING,
                "type": "depository",
                "balances": {"current": round(checking, 2)},
            },
            {
                "account_id": CARD,
                "type": "credit",
                "balances": {"current": round(card, 2), "limit": CARD_LIMIT},
            },
        ]

    def liabilities(self, as_of: date) -> dict[str, Any]:
        past = [s for s in self.statements if s["date"] <= as_of]
        latest = past[-1] if past else None
        paid = [t for t in self.served(as_of) if t["account_id"] == CARD and t["amount"] < 0]
        last_payment = paid[-1] if paid else None
        current = self.balances(as_of)[1]["balances"]["current"]
        credit = {
            "account_id": CARD,
            "aprs": [{"apr_type": "purchase_apr", "apr_percentage": APR}],
            "is_overdue": False,
            "last_payment_amount": -last_payment["amount"] if last_payment else None,
            "last_payment_date": last_payment["date"] if last_payment else None,
            "last_statement_issue_date": latest["date"].isoformat() if latest else None,
            "last_statement_balance": latest["balance"] if latest else None,
            "minimum_payment_amount": max(
                25.0, round((latest["balance"] if latest else 0) * 0.02, 2)
            ),
            "next_payment_due_date": latest["due"].isoformat() if latest else None,
        }
        return {
            "accounts": [
                {
                    "account_id": CARD,
                    "balances": {"current": current, "limit": CARD_LIMIT},
                    "type": "credit",
                }
            ],
            "liabilities": {"credit": [credit], "mortgage": None, "student": None},
        }
