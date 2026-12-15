---
paths:
  - "services/api/**"
---

# API and security rules (services/api)

Full history: `docs/history/claude-md-2026-12-15.md` "Security conventions". The security owner (the Director) reviews any change to `app/security/`, `tools/denylist.txt`, `tools/network_allowlist.txt` or `docs/security/`, and the matching security document is updated in the same PR.

- **Ownership:** every route touching a user-owned row goes through `app/security/authz.py` (`get_owned`, `owned_by`). Someone else's row is 404 `not_found`. Every new router adds a cross-user case to `tests/authz/`; `tests/security/test_route_guards.py` covers new routes, and a public route goes in its `PUBLIC` set on purpose.
- **Callers:** routers take `caller: Annotated[Caller, Depends(require_unlocked)]`. Use `require_step_up` for export, delete, email change, plan change, bank link and passkey or device removal. Use `require_session` only for the sign-up steps before the first passkey.
- **Limits and plans:** abuse-prone routes declare `Depends(rate_limited("<scope>"))`; values live only in `rate_limit.LIMITS`. Plan gating goes through `rules_server/entitlements.py`; prices and limits live only in `plans.yaml`.
- **Audit and alerts:** security events call `audit.record(...)` (closed `AuditAction` enum; never amounts, merchants or free text). Sign-in changes call `security_alerts.send_alert(...)` too. Errors that need a person go through `services/ops_alerts.report`.
- **Outbound HTTP** only through `outbound_client()`. A new host goes in `tools/network_allowlist.txt` and its copy in `app/security/network_allowlist.txt`. Stripe and Plaid are plain REST, no SDK.
- **Webhooks** (`app/webhooks/`): verify the signature on the raw body first, and record each event id so a redelivery changes nothing.
- **Settings** have no default secrets. A new secret goes in `app/config.py`, `.env.example`, `docker-compose.yml`, `tests/_env.py` and the secret store.
- **Migrations** are hand-written, and a test diffs them against the models.
- **Deletion** only through `services/deletion.soft_delete` / `purge_due`. Push only through `services/push.send`; never an amount, merchant or account in a push or alert label.
- **Tests** drive real endpoints with `tests/auth_flow.py` and the software authenticator in `tests/webauthn_fake.py`.
- **Public routes answer the same way whether or not an account exists**; nothing cookie-authenticated goes under `/api/public/`, and the site origin is never added to `STACKD_ORIGINS`.
- **Alerts leave the device as dates, types and dedupe keys only**; labels are the fixed strings in `services/alerts.LABELS`.
