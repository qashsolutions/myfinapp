# Bank and card linking (Phase 3)

*Version 1.1, effective October 16, 2026 (first adopted October 13, 2026). Owner: the Director of Qash Solutions Inc. Chunk 3.1 of docs/spec.md: "Provider chosen; per-connection cost fits the plan price". Linking stays off in production until Plaid approves production access: the API offers it only when the `STACKD_PLAID_*` settings are present.*

This is the record behind the bank and card linking section of docs/spec.md: read-only, on the Connected plan, and part of launch (owner decision, October 12, 2026). The public wording on the website and in the app must match what is written here.

## Provider

**Plaid**, chosen for the build on October 11, 2026, when the owner opened a Plaid account and enabled the sandbox. Stripe Financial Connections was the other option in the spec.

| | Plaid | Stripe Financial Connections |
|---|---|---|
| Coverage (US banks and card issuers) | Broad; liabilities data for credit cards | Banks well covered; no credit-card liabilities data |
| Card details (chunk 3.5: statement balance, due date, minimum, limit, APR) | `/liabilities/get` | Not available, so 3.5 could not be built |
| Linking screen without third-party script in our app | Hosted Link: the user is sent to a Plaid page and comes back | Stripe.js in the page |
| Pricing | Per connected Item per month, per product: Transactions $0.30, Liabilities $0.20 (Plaid's rate card, October 13, 2026) | Per account and per refresh: not quoted |

Card details decided it: chunk 3.5 needs liabilities data, and only Plaid provides it.

### Products enabled

| Plaid product | Enabled | Why |
|---|---|---|
| Transactions | yes | Money in & out, the forecast, recurring detection (chunk 3.3) |
| Liabilities | yes | Card statement balance, due date, minimum, limit, APR (chunk 3.5); mortgages and student loans' balance, rate, payment, due and payoff dates; auto and other loans' balance (December 6, 2026) |
| Recurring Transactions, Enrich, Transactions Refresh | no | Recurring bills and categories come from our own versioned rules; provider categories are ignored (hard constraint 1). Refresh is an extra per-call cost |
| Investments (Holdings) | requested December 6, 2026; off until approved | Investment and retirement account values for Net worth: the balance per account only, never holdings or trades passed on |
| Auth, Identity, Balance, Signal, Transfer, Payments, Investment Transactions, Income, Assets | no | Account / routing numbers, identity data, money movement and trading are out of scope by spec |

## Cost against the plan price

Connected is $7 a month or $65 a year (`plans.yaml`, owner decision October 22, 2026; $9.99 / $95.88 before), with up to 5 connections since December 6, 2026 (3 before; Founding keeps 3).

| Per connection per month | Transactions | Liabilities (cards only) | 3 connections, worst case | Share of the monthly price |
|---|---|---|---|---|
| Plaid's rate card, October 13, 2026 | $0.30 | $0.20 | $1.50 | about 21% of $7 monthly; about 28% of the yearly price (about $5.42 a month); about 48% of a Founding membership ($150 over 48 months, about $3.13 a month) |

**December 6, 2026 (owner):** Connected links 5, Founding 3. Liabilities now also reads mortgages and student loans (the same product, no new fee); auto and other loans give their balance only. **Investments** (Holdings, $0.18 per connection a month from the Dashboard's price on December 6, 2026; Investment Transactions at $0.35 is not used) was requested that day and stays off (`plans.yaml` `linking.investments`) until Plaid approves it. Worst case at 5 connections, each with cards and investments: 5 × ($0.30 + $0.20 + $0.18) = $3.40 a month, about 49% of $7 monthly and 63% of the yearly price; most connections carry fewer products. The Dashboard shows a cap of 200 connections per product on our plan; `stackd-api revoke-links` emails the admins once live connections reach 150 and 180 (`linking.plaid_item_warn`), counts only.

An Item is one login at one institution: a checking account, a savings account and a card at the same bank shared in one sign-in are one Item. Most users are expected to link one or two. Plaid's billing documentation answers the partial month: an Item is billed every month while a valid access token exists for it, and an Item created or removed mid-month is billed for the whole month (no pro-rating). So a link we would not keep is never exchanged for an access token (step 3). Still to confirm with Plaid before signing: whether Liabilities is billed on Items with no card, and any monthly minimum or platform fee.

The worst case is 3 card connections, each billed for both products. Connections are counted the way Plaid bills them: one Item (one login at one institution) is one connection, so a bank account and a card shared in the same sign-in count once.

## How linking works

1. **Start.** The user taps Connect on Me → Linked banks & cards, reads and ticks "Before you link" (the person's permission, below). The app runs the step-up passkey check, then calls `POST /api/linking/start` with those words. The server checks the plan's `bank_links_max` and asks Plaid for a link token with `products: [transactions]`, liabilities as optional, `hosted_link.completion_redirect_uri` back to the app, and a pseudonymous `client_user_id` (an HMAC of the user id, not the email). The app sends the browser to Plaid's hosted page.
2. **At Plaid.** The user picks the institution and signs in on the bank's own page (OAuth) or inside Plaid's screen, then chooses which accounts to share. We never see the bank's username or password.
3. **Finish.** Plaid sends the browser back to `/me/linking/done`. The app calls `POST /api/linking/finish`, the server reads the outcome from `/link/token/get`, exchanges the public token for an access token, encrypts it and stores the connection. The account list (name, last four, type) goes back to the device and is **not kept** on the server. Following Plaid's guidance, two links are never exchanged, so no billable item exists for them and their public tokens expire unused: a bank the user already has a working connection to (matched on Plaid's institution id; the app says it is already linked and points to Sign in again), and a link past the plan's limit of connections.
4. **Sync (chunk 3.3).** The device calls `POST /api/linking/{id}/sync` with its cursor; the server opens the token, calls `/transactions/sync` (up to 4 pages of 500 per request; the device asks again while `has_more`), and returns only transaction id, account id, date, direction, cents, the merchant or name text, the pending flag and the pending id, plus each account's current balance. Provider categories, locations, logos, payment channels and counterparties are dropped on the server. Nothing is stored; the connection notes only `last_synced_at`. The device runs the rows through the same masking, fingerprint, categoriser and transfer rules as an uploaded statement, adopts an uploaded entry that is the same transaction (fingerprint, else same day, amount and direction in the same account) instead of adding a second, and saves the cursor with the rows in one transaction. It pulls on open, on return to the foreground and every 15 minutes, and only if it has a linked account; the person can turn that off (Refresh automatically, `settings` `linking.auto_refresh`, on by default; December 6, 2026), and then it pulls only on Refresh now. **Bring it here (December 6, 2026).** A device that holds none of a connection's accounts (another device linked it, or this one's data was cleared) calls `POST /api/linking/{id}/accounts`: the server opens the token, calls `/accounts/get` and returns name, last four, type and subtype, the same as finishing a link, and keeps none of it; the device attaches them and runs a first sync from the start. It needs a plan that links (403 `plan_required`), answers 404 for someone else's connection, and marks a connection `login_required` when the bank asks for a sign-in.
5. **Webhooks.** Plaid posts to `POST /api/webhooks/plaid` (set `STACKD_PLAID_WEBHOOK_URL`). The `Plaid-Verification` ES256 JWT is checked against Plaid's published key, must be under 5 minutes old and must carry the SHA-256 of the exact body. The webhook carries no transaction data and we fetch none: it only flags the connection (`updates_available`, `login_required`, `revoked`, repaired, new accounts available), and the device pulls next time it opens. Plaid's keys are cached for a day and a key Plaid marks `expired_at` verifies nothing; an unknown key id is remembered for 10 minutes and at most 10 key lookups go to Plaid a minute, so made-up key ids can't make us call Plaid on every request (October 24, 2026).
6. **Disconnect.** One tap, with no step-up so leaving is never harder than joining. The server calls `/item/remove`, which revokes the token at Plaid, then deletes our copy. If Plaid can't be reached the connection is marked `revoke_pending`, disappears for the user at once, and `stackd-api revoke-links` retries it. Nothing brings it back: Plaid's webhooks, a sync, a card read or a relink leave a `revoke_pending` connection as it is (one conditional update, `app/linking/status.py`), and only a revoke that succeeds ends it (October 29, 2026). Account deletion does the same, and the final purge waits until every token is revoked. Disconnect stays open whatever the plan's state: Linked banks opens even when a plan has ended or a payment is on hold, so no one is stuck with a connection (November 26, 2026, invariant 97).
7. **Dormancy (chunk 3.4).** A connection unused for 60 days (opening the app counts: the pull it makes on open, `POST /api/linking/{id}/sync`, even when the bank asks for a new sign-in; reading `GET /api/linking` writes nothing, October 28, 2026) is revoked by `stackd-api revoke-links`, audited as `bank_auto_revoked`, and its owner gets an always-on email; the device drops the link on its next open and keeps every entry.
8. **Reads need a plan that links (October 24, 2026).** Sync, card details and Sign in again answer 403 `plan_required` once the Connected plan or trial has ended: connections are kept so resubscribing picks up where it left off, but neither the bank's data nor the per-connection bill runs on for free; the account's deletion, 7 days after the plan ends, revokes them. A plan that starts and doesn't link (switching down to Private, or Private bought at checkout or in a store after a Connected trial) revokes them at once instead, and "Before you subscribe" says so first (November 26, 2026, invariant 98). A Connected trial links one bank, and when a trial ends on an account that never paid, its banks are revoked then, said the day before and when it ends (November 28, 2026, invariant 99).
9. **Sign in again.** When the bank asks for a fresh sign-in (`ITEM_LOGIN_REQUIRED`, from a sync or a webhook) the app offers Sign in again: Plaid's update mode on the same item, no new products, finished through the same `/finish`.
10. **New accounts at a linked bank (November 23, 2026).** People pick which accounts to share (Account Select, multi-select), so an account opened later is never read until they choose it. Plaid's `NEW_ACCOUNTS_AVAILABLE` webhook marks the connection (`new_accounts_at`), and Linked banks offers "New accounts at <bank>" with Add them and Not now. Add them is `POST /api/linking/{id}/add-accounts`: a passkey check and the day's hold after an email-only recovery, as for a new link, because it shares more; then Plaid's update mode with account selection on the same item, so no new connection and no second monthly fee. Finishing it clears the mark, sends the always-on "Your shared bank accounts changed" email and audits `bank_accounts_added`; leaving Plaid's page, Plaid failing, or a newer webhook that arrived during the trip keeps it. Not now (`POST /api/linking/{id}/new-accounts/dismiss`) clears it until the next webhook. A connection withdrawn at the bank (`revoked`) is not offered and answers 409. Invariant 96.

The app never loads Plaid's JavaScript. Hosted Link keeps third-party code off our origin, so the app's "loads no third-party resource" rule still holds.

## What the server stores per connection

| Field | Why |
|---|---|
| user id | Owner |
| provider `item_id` | Needed for webhooks and `/item/remove` |
| access token, encrypted | The only way to read the connection; never sent to the device |
| institution name | So the list of connections and the security alert can name the bank |
| Plaid's institution id | So a second link to a bank the user already has is refused before it becomes a billable item |
| when the person's permission started (`authorized_at`), which words they ticked (`consent_id`), when the renewal email went (`renew_noticed_at`) | The one-year permission and its single reminder (December 6, 2026; below) |
| status (ok / login required / revoked), created, last used, last synced, updates available, new accounts available (a date) | Disconnect, the 60-day dormancy rule, and telling the device when to pull, ask the user to sign in again, or offer accounts the bank added |

Nothing else: no account numbers, no balances, no transactions, no account names. Transactions and card details are fetched on request and passed straight through to the device (chunk 3.3). The `/transactions/sync` cursor is held by the device, so the server keeps no reading state either.

## The person's permission (December 6, 2026)

Built to the authorized-third-party duties of the CFPB's 2024 Personal Financial Data Rights rule (Section 1033). That rule is enjoined and the CFPB is rewriting it, so these follow the strictest version that exists; wording and values move when a final rule does. The permission's wording is part of the one-time legal review before launch.

- **Before linking**, "Before you link" shows, as the server wrote them (`app/linking/authorization.py`, version `LINK_CONSENT_VERSION`): who reads (Qash Solutions Inc., through Plaid), from where (the bank and the accounts the person picks at Plaid), what (transactions and balances; for cards statement balance, due date, minimum, limit and APR), why (their budget, spending, bills and cards in Qash, nothing else), never (move money, see bank passwords or account numbers, sell data, show ads), how long (one year), how to stop (Disconnect, or my.plaid.com) and what is kept (entries on the device, no transactions on our server). The person ticks "I allow Qash to read the accounts I choose for one year." `POST /api/linking/start` takes those words back, builds them again and refuses any difference (409 `consent_mismatch`) or an older version (409 `consent_outdated`) before asking Plaid for anything.
- **Kept:** each agreement is a `link_consents` row (kind link or renew, version, the lines and the ticked sentence, when, a keyed pseudonym of the IP), deleted with the account. It is shown under "What you agreed to" on each bank (`GET /api/linking/{id}/consent`) and is in the export (`link_consents`).
- **A year:** each bank is read for `linking.authorization_days` (365, plans.yaml) from its link or its renewal. From `renew_notice_days` (30) before the end, Linked banks shows "Renew · Reading stops <date>" with Keep reading, and `stackd-api revoke-links` sends one "Keep reading your bank in Qash?" email per term (always on, no amounts). Keep reading shows the same words for that bank and, ticked, starts another year (`POST /api/linking/{id}/renew`; nothing reaches Plaid). Past the end, sync, card details, Bring it here, Sign in again and Choose accounts answer 403 `renew_required` before any call to Plaid; Disconnect stays one tap; an unread bank then falls under the 60-day dormancy rule and is revoked.
- Banks linked before December 6, 2026 start their year from their link date and say "Linked before we showed these terms" until they renew.

## Token handling

- Encrypted with AES (Fernet) under `STACKD_LINK_TOKEN_KEY`, a key used for nothing else. In production it comes from the host's secret store, or a KMS-wrapped key when the host provides one. Rotating it means re-encrypting every row; the key id is stored with each token.
- Decrypted only inside the request that calls Plaid; never logged, never returned to the device, never in an export.
- The Plaid client id and secret live only in the secret store (`services/api/.env` locally, gitignored). They are never in chat, in git or in CI logs.
- Outbound calls go to `sandbox.plaid.com` or `production.plaid.com` only, through `outbound_client`; both are on the network allowlist.
- A failed Plaid call logs the endpoint, HTTP status, Plaid's `error_type`, `error_code` and `request_id` (what Plaid support asks for), and nothing else: no tokens, request bodies or Plaid's error message, which can name the bank.

## What Plaid shows users

Set in the Plaid dashboard on October 16, 2026, on the default Link customization (the one our link token uses, since it names no other):

- **Use cases** (Data Transparency Messaging, chosen from Plaid's fixed list): "Track and manage your finances", "Pay down debt", and "Track, manage, and build your credit". The first two match what is built. Tracking and managing credit is built (card utilization, pay in full, due dates, the payoff planner), and since October 28, 2026 so is **Credit habits** (spec "Bills & debt"): on-time payments by each due date, the share of the limit used against a 30% guide and paying the statement in full, from the person's own card data on the device, education only, with no score and no bureau data. Nothing on the website or in the app claims Qash raises a score.
- **Summary of the data we access**, given to Plaid for its other platforms: "Qash reads your account names, balances, transactions and credit card details (balance, credit limit, minimum payment, due date and interest rate) so you can see where your money goes. It uses them for your budget, savings goals and upcoming bills, and to track and pay down card debt. Access is read-only and can never move money. Your transactions are kept on your device, not on our servers; if you turn on backup, it is encrypted on your device with a key we never have."
- **Logo** for OAuth registration: the Rising Q (the same mark as the app and website).

A change to any of these in the dashboard is recorded here.

## Checks before production

- [x] Plaid's rate card is filled in above, and the cost fits Connected's monthly and yearly prices (the Director, October 13, 2026). The Founding price is thin at 3 connections, so Founding memberships are limited in number; the limit is set before the offer opens.
- [x] Plaid production access is approved: company profile, security questionnaire, the privacy policy at `https://qash.solutions/privacy` naming Plaid. *Approved October 16, 2026; the four security attestations were submitted the same day.*
- [ ] Plaid's terms and data agreement are signed (security owner); the privacy policy names Plaid (done: https://qash.solutions/privacy).
- [ ] OAuth institutions: the redirect URI is registered in the Plaid dashboard for the production app host.
- [ ] The website's security page and the in-app link screen match this document (security owner).
- [ ] `docs/security/vendors.md` row moved to approved (security owner).
