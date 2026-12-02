"""Send feedback (owner decision, December 1, 2026; invariant 129).

A signed-in person writes a few lines; the server emails them to the admins
(STACKD_ADMIN_EMAILS) with who sent it, the screen they were on and their device, and keeps
nothing: no table, no audit text, no log of the words. It is the one route that carries text a
person wrote to Qash, and only because they chose to send it.

- POST /api/feedback  {text, screen}  204; 503 feedback_unavailable with no admin to tell
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session as DbSession

from app.config import get_settings
from app.db import get_db
from app.rules_server.entitlements import access
from app.security.csrf import same_site_only
from app.security.principal import Caller, require_unlocked
from app.security.rate_limit import rate_limited, session_or_ip
from app.services.email import feedback_message, get_sender

router = APIRouter(
    prefix="/api/feedback", tags=["feedback"], dependencies=[Depends(same_site_only)]
)

TEXT_MAX = 1000


class FeedbackIn(BaseModel):
    text: str = Field(min_length=1, max_length=TEXT_MAX)
    # The app's path the person was on, never a query or fragment.
    screen: str = Field(default="/", max_length=120, pattern=r"^/[A-Za-z0-9/_\-]*$")


@router.post(
    "",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(rate_limited("feedback", key=session_or_ip))],
)
def send_feedback(
    body: FeedbackIn,
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
) -> Response:
    text = body.text.strip()
    if not text:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail="empty")
    admins = [e.strip() for e in get_settings().admin_emails if e.strip()]
    if not admins:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="feedback_unavailable")
    state = access(db, caller.user)
    plan = "Tester pass" if state.get("pass") else f"{state['state']} · {state['plan']}"
    sender = get_sender()
    for to in admins:
        sender.send(
            feedback_message(
                to,
                text,
                from_email=caller.user.email,
                name=caller.user.display_name,
                screen=body.screen,
                device=caller.session.device_label,
                plan=plan,
            )
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
