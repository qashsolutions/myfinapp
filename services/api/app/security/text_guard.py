"""No request body carries a NUL character (round 7, November 30, 2026; invariant 112).

Postgres refuses NUL in text, so a JSON body with "\\u0000" in any string crashed the request
(found attacking the local API: a display name "Sam\\u0000" answered 500 and dropped the
connection). Refused here, once, for every route: 422 `invalid_text`. Webhooks are left alone so
their signatures are checked over the exact bytes sent; they are verified before anything is
read, and their senders never put NUL in a field.
"""

from __future__ import annotations

import json

from starlette.types import ASGIApp, Message, Receive, Scope, Send

SKIP_PREFIX = "/api/webhooks/"
_NUL_ESCAPE = b"\\u0000"


class TextGuard:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope["method"] in ("GET", "HEAD", "OPTIONS")
            or scope["path"].startswith(SKIP_PREFIX)
        ):
            await self.app(scope, receive, send)
            return
        chunks: list[Message] = []
        body = bytearray()
        more = True
        while more:
            message = await receive()
            chunks.append(message)
            if message["type"] != "http.request":
                break
            body += message.get("body", b"")
            more = message.get("more_body", False)
        if _NUL_ESCAPE in body or b"\x00" in body:
            payload = json.dumps({"detail": "invalid_text"}).encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": 422,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(payload)).encode()),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": payload})
            return

        async def replay() -> Message:
            if chunks:
                return chunks.pop(0)
            return await receive()

        await self.app(scope, replay, send)
