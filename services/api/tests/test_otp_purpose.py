"""One live code per address and purpose (December 1, 2026; found in the pen test): a code
asked for one purpose (say the public deletion page) never retires or delays an in-flight code
for another (sign-in), while a lockout still covers the whole address."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.config import get_settings
from app.db import get_session_factory
from app.services import otp


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    return None


def fresh() -> str:
    return f"purpose+{uuid.uuid4().hex[:8]}@example.com"


def test_a_deletion_code_never_retires_a_sign_in_code() -> None:
    email = fresh()
    now = datetime.now(UTC)
    with get_session_factory()() as db:
        sign_in, _ = otp.request_code(db, email, ip="203.0.113.5", now=now)
        db.commit()
        # Someone asks for a deletion code for the same address right after (no wait needed).
        otp.request_code(db, email, ip="198.51.100.7", purpose=otp.DELETE_ACCOUNT, now=now)
        db.commit()
        # The person's sign-in code still works.
        otp.verify_code(db, email, sign_in, now=now + timedelta(seconds=5))
        db.commit()


def test_a_lockout_still_covers_every_purpose() -> None:
    email = fresh()
    now = datetime.now(UTC)
    with get_session_factory()() as db:
        code, _ = otp.request_code(db, email, ip="203.0.113.5", now=now)
        db.commit()
        wrong = "000000" if code != "000000" else "111111"
        for _ in range(get_settings().otp_max_attempts):
            with pytest.raises(otp.OtpError):
                otp.verify_code(db, email, wrong, now=now)
            db.commit()
        with pytest.raises(otp.OtpError) as locked:
            otp.request_code(db, email, ip="203.0.113.5", purpose=otp.DELETE_ACCOUNT, now=now)
        assert locked.value.code == "locked"
        with pytest.raises(otp.OtpError) as still:
            otp.verify_code(db, email, wrong, purpose=otp.DELETE_ACCOUNT, now=now)
        assert still.value.code == "locked"
