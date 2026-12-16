# Invariants

Rules that must hold whatever the person does and in whatever order. Each names the tests that
guard it. A change that touches one of these data paths is not done until its rule still has a
test that would fail if the change broke it.

Most of the defects found in review (October 25, 2026) were one of two kinds: a fix applied to one
path but not its sibling, or two features that each work but break together. The rules below are
written against both.

## Money is counted once

1. **Every bank cent counts once.** An imported, linked, split, renamed or posted entry, plus its
   split parts, adds up to the bank's row. Split parts never carry `provider_txn_id`; sync sets
   the entry to the bank's amount minus all its parts, a part split again included (parts are
   collected all the way down, for the sum and for removal; October 28, 2026). Every balance
   (Next 30 days, net worth and its history) counts the entry and all its parts; readers that
   compare with the bank's amount (recurring payees, matching upcoming bills) use
   `entries/splits.ts` `bankRows`.
   Deleting a part in the editor gives its amount and its own parts' back to the entry it was
   split from, and a part's new amount moves the difference there (`splits.centsBackToParent`;
   October 28, 2026).
   `apps/web/tests/invariants/money-month.test.tsx` "a part split again…", "a split entry
   after the balance…" · `splits.test.ts` · `entries.test.tsx` "deleting a split part gives its
   money…", "a part's new amount moves the difference…" ·
   `linked-sync.test.tsx` "a split linked entry"
   · `money.test.tsx` "splits an entry into two parts that still add up"
2. **A transfer is both sides or neither.** Marking, matching or unmarking one side does the same
   to the other, linked by `transfer_pair_id`.
   Marking by hand (the entry editor, Sort your spending) pairs the matching other side through
   `entries/transfers.ts`, the same rule import and sync use. Import, sync and marking by hand
   take one candidate test, `transfers.isTransferCandidate`: not already a transfer or paired,
   not pending, never a split part or parent, and never a row the same sync page removes
   (October 28, 2026). A split part (or a split parent) is never
   a transfer side; both sides posting in one sync page stay paired; when one side goes
   (deleted, with its account, or by the bank) the other counts again (`releasePartners`).
   `import-flow.test.tsx` "an import never offers a split part…" · `linked-sync.test.tsx` "a
   transfer is never paired with a row the same page removes" ·
   `import-flow.test.tsx` "a confirmed transfer marks both sides…", "unmarking one side…",
   "marking an entry a transfer by hand…" · `review.test.tsx` "a transfer marks and pairs…" ·
   `linked-sync.test.tsx` "a split part is never taken…", "both sides … in the same page…",
   "a row the bank removes…" · `import-flow.test.tsx` "deleting one side of a transfer…" ·
   `money-month.test.tsx` "a transfer marked by hand…" ·
   `linked-sync.test.tsx` "a card payment from checking pairs…", "a posted transfer stays paired…"
3. **Every screen shows the same month.** Home, Money in & out, Insights and the recap read one
   set of rules over the same entries (`counted()`, transfers out), so their numbers agree.
   `money-month.test.tsx`
4. **Don't count leaves spending, never balances or net worth.**
   `not-counted.test.tsx`
5. **A jar's balance is deposits minus withdrawals, everywhere; moving between jars sets nothing
   aside.** Any reader of `goal_events` reads withdrawals; "set aside" counts `newMoneyIn`.
   `home.test.tsx` "money moved out of a jar…" · `recap.test.tsx` · `money-month.test.tsx`

76. **A shared bill counts once, as the person's own share** (November 8, 2026; split bills).
   A bill paid on a card splits that entry: the person's share keeps its category and the rest
   is a not-counted part "Owed to me", so the parts still add up to the bank's row (rule 1).
   Money a friend sends back is "Paid back", never income; a payment sent to settle is spending
   once, in the category the person picks. Tests: `apps/web/tests/invariants/money-month.test.tsx`
   "a split bill counts the share once" (chunk S.3).
   Addendum (S.6, November 10, 2026): a payment I send to settle is spending once, added by
   Mark paid only when asked (on by default only with no statements and no linked accounts,
   whose bank row already counts it), `entries.split_settle` = `<group>:<settlement>`;
   money-month "paying a friend back is spending once" · `splits-screens.test.tsx` "paying Sam
   back…", "with statements on this device…".

## What the person did survives

6. **Edits survive a sync.** A name, category, note, tags, Don't count, transfer and recurring
   marks, a receipt and a split survive an update and a pending row posting.
   `linked-sync.test.tsx` "keeps the person's names…", "a posted row keeps what the person did…"
7. **A queued server value is never lost to an older send.**
   `server-queue.test.ts`
18. **A write applies to what is stored now, and the newest input wins.** Budget moves, assigns,
    their undos and Start from last month read the stored line inside their transaction, never
    a screen's snapshot; an undo reverses its own amount and keeps edits made since; a screen
    that saves on every keystroke (Later) saves only the newest one. A form filled from stored
    values takes input only once they are in, and never reloads them over what the person is
    typing (the entry editor waits for its entry; Budget's pay form fills once; October 27,
    2026). A bank sync plans a page from a read, then checks every row it read inside its write
    transaction; one changed meanwhile means the page is planned again from what is stored now
    (October 28, 2026).
    `linked-sync.test.tsx` "an edit saved while a sync is working survives it…" ·
    `seams.test.ts` · `later-order.test.tsx` · `tags-notes.test.tsx` "the editor takes no
    input…" · `budget.test.tsx` "editing a saved paycheck…"

## Nothing hangs, nothing leaks

8. **No screen waits forever for a number, or shows one for something else.** The engine
   answers or fails every call, also when the worker cannot load (one call that throws fails
   alone, and a worker that crashes after working is replaced, so heavy calls stay off the
   page); a screen never asks it for a range that ends before it starts (Money in & out stops
   at this month), and a hidden card's picture (the what-if line) goes with it.
   `engine.test.ts` · `money.test.tsx` "never steps past this month…" · `forecast.test.tsx`
   "drops the what-if line when the Try card is hidden…"
9. **Money data never leaves the device** (statements, entries, receipts, amounts, merchants);
   only ciphertext, group percentages and dates / types / keys for alerts do. The sweep reads
   every request whole: the URL with its query string, every header and the raw body (October
   28, 2026). A receipt photo keeps no metadata wherever it hides: between scans, or after the
   end of the image (a phone's second JPEG with its own EXIF, a motion-photo video).
   `leak-sweep.test.tsx` (with "the sweep itself") · `import-flow.test.tsx` `onlySessionReads` ·
   `groups.test.tsx` · `notifications.test.tsx` · `receipts-strip.test.ts`
10. **The two engines agree.** Python and TypeScript answer every golden case the same way, and
   no rule returns an amount past 2^53 − 1 cents (JavaScript's largest exact integer): the growth
   rules answer `too_large` there, with goldens on both sides of the line. A month-by-month loop
   whose balance can grow (the payoff plan, consolidation, What if's debt lever) stalls instead,
   before a balance with its month's interest or the total owed passes the line, so a high rate
   with no payment is "Stalled", never an error (October 29, 2026;
   `*_stalls_before_the_balance_overflows`, `a_balance_at_the_limit_stalls_in_its_first_month`). Text and dates are
   the known traps (October 27, 2026): strings are ordered by code point (`text.ts`
   `compareText`, never `localeCompare` or `<`), whitespace is one spelled-out list in both
   engines, n-grams count characters, and years 1–99 are those years. Each trap has a golden that
   fails on one side if it comes back (`*_by_character_code`, `*_by_code_point`,
   `whitespace_is_one_list`, `year_*`, `ngrams_count_characters_not_utf16_units`).
   The app follows the same rules (`lib/order.ts`, `@stackd/rules/dates`).
   `services/rules/tests` · `packages/rules` (`text.test.ts`) · `apps/web/tests/engine/golden.test.ts` ·
   `apps/web/tests/unit/text-and-dates.test.ts`

11. **An error never fails silently.** On the server it emails the admins (type and place only,
    throttled, never raising itself); in the app a broken screen shows a way out and sends nothing.
    A new payment dispute always reaches the admins, also when no plan in the app matches it,
    since Stripe wants evidence before its deadline either way.
    `services/api/tests/test_ops_alerts.py` · `crash-screen.test.tsx` · `test_billing_hardening.py`
    "a dispute on a charge no plan matches still reaches the admins"

20. **"Nothing there" means nothing is there.** An answer that tells the device there is
    nothing (no backup, nothing older) is never given for a reference that went stale
    meanwhile: a `before` copy pruned while a restore walked back answers 409 `backup_gone`,
    and the device starts again from the newest, skipping copies it already could not open.
    `test_backup.py::test_stepping_back_from_a_pruned_copy_says_so_instead_of_no_backup` ·
    `backup-walk.test.ts`
21. **A backup is one moment, and a merge keeps what is newest** (October 28, 2026). A snapshot
    is read in one transaction, so a delete and its tombstone are both in it or both out. A row
    whose id can come back (a milestone is `<goal>:<bps>`) syncs newer-wins by `updated_at`, and
    adding it back clears its own tombstone, so an old removal from another device never
    deletes it again (and its cheer never plays twice). A merge skips only a row a unique index
    already holds, when adding it or writing a newer copy, and counts it; any other failure
    stops the merge, and a pull that fails still lets the device push its own backup (nothing
    is pruned then).
    `backup.test.ts` "a milestone removed and added back…", "a row a unique index already
    holds…", "a newer row a unique index already holds…", "builds the snapshot in one read
    transaction…" · `backup-prune.test.ts` "a merge that fails still lets this device push…"
22. **Removing something removes what hangs off it** (October 28, 2026). An account takes its
    entries, imports, anchors, mapping and kept files, its entries' receipts and photos, its
    card details and its net worth choice (with a tombstone where the table syncs); an entry
    takes its split parts (a part's parts too) and its receipt and photo, also when the bank
    removes it; a photo replaced on an entry takes its old receipt, and so does one the person
    removes, one or all (retention takes the photo and the text read from it). Nothing is left on the device that no screen can
    reach.
    `settings-data.test.tsx` "manages accounts…" · `entries.test.tsx` "edits and deletes an
    entry…", "deleting a split entry…" · `linked-sync.test.tsx` "a row the bank removes takes
    its receipt…" · `receipts.test.tsx` "replacing an entry's photo…", "removing a photo removes
    its receipt record too…"
24. **Forgetting an old removal never brings the row back** (October 28, 2026). Tombstones older
    than `TOMBSTONE_HORIZON_DAYS` (180) are dropped only after a sync, with backup on and the last
    full pull within the horizon; never with backup off, never during a merge, never in tables
    whose rows may have no time (`UNSTAMPED_TABLES`). The newest dropped `deleted_at` is kept
    (`backup.tombstones_pruned_before`, device-only) and sent in every snapshot; a merge never adds
    a row this device lacks whose own time is at or before it, and takes a newer record from any
    snapshot it merges. Absence in a snapshot never deletes; only a tombstone does.
    `backup-prune.test.ts`
25. **The export holds everything the person made** (October 28, 2026). Every Dexie table is in
    "Download all my data" except device-only bookkeeping a restore rebuilds (`computed_results`,
    `forecasts`, `server_queue`, `tombstones`, named in `data/export.ts`), kept statement files
    included, and entries carry what rebuilds their splits and pairs. A new table joins the
    export or that list. It is never a key to the data (October 29, 2026): device secrets and
    sync bookkeeping (`backup.*` with the backup and recovery keys, `household.key`, the alert
    salt and hash, linking cursors) are left out through `EXPORT_LEFT_OUT_SETTINGS`; a new
    secret setting joins that list. Found when the ZIP carried `backup.key`.
    `settings-data.test.tsx` "the export holds everything the person made…" ·
    `export-secrets.test.ts`
28. **Qash says only what the person's own data shows** (October 28, 2026). It cannot see
    whether a service is used, so the subscription check asks ("Still using …?") and states
    facts from the charges (a price rise, a trial that became a charge, a renewal, services of
    one kind); it never says "unused", never pushes or emails about it, and nothing about it
    leaves the device. Fixed vs flexible splits the same Month Out (fixed + flexible = Out) and
    keeps the same Kept as Money in & out.
    `subscription-check.test.tsx` · `fixed-flexible.test.tsx` · `money-month.test.tsx` "Fixed vs
    flexible splits the same Out…"
29. **An alert key never names a category or an amount** (October 28, 2026). A budget alert
    leaves the device as a date, the type `budget_pace` and `budget:<YYYY-MM>:<tag>:<level>`,
    where the tag is 16 letters a–p (`alerts.tag`: FNV-1a over a random value kept on the device
    and the category's id, so the server cannot work back from it). `alerts.schedule` refuses any
    other tag and the API refuses any other key shape; the push label is fixed text. "What
    helped" answers leave as choice ids from the fixed list only, and the group sees totals only:
    a member sees them once at least two members other than themselves answered (signed off by
    the owner, October 29, 2026), so no one can take their own answer away and read another's; leaving
    or being removed clears the answer, and rejoining starts without it
    (`tests/test_group_helped.py`).
    golden `alerts.schedule/budget_tag_must_be_letters` · `notifications.test.tsx` "a budget
    alert carries a month, a tag and a level…" · `test_budget_alerts.py` · `leak-sweep.test.tsx` ·
    `test_group_helped.py` · `budget-helped.test.tsx` "What helped"
30. **One reading, said once, wherever it appears** (October 28, 2026). Where two screens show
    the same thing they read it through one helper: Budget's "Close" / "Over", the budget alert
    and the month review's lines over all use `paceLines` (something planned, never the save
    bucket) at `alertLevels` of the person's own "Tell me at", and each bar's ticks sit at that
    same level (`closeLevelBps`). A line the person switched off (`budget.alert_off`, October 29,
    2026) leaves the alert only (`alertLines`), never the reading: its word and bar stay, and it
    makes no schedule item at all (`adjust-visuals.test.tsx`). A jar that grows over time is
    read only by `growth.goal_plan` / `goal_pace`: no flat weekly pace on its screen, list row
    or quick chip, no behind-pace alert or Home move, no What if months-to-fill. A screen that
    gathers other cards (the month review) never repeats the word or the number another of its
    cards already leads with.
    `month-review.test.tsx` "builds over_plan…" · `budget-helped.test.tsx` "Close follows the
    person's own Tell me at…" · `grow-whatif.test.tsx` "a grows jar shows one monthly amount…",
    "never feeds the flat behind-pace alert", "Spend less never fills a grows jar"
38. **A month on screen counts up to the day it shows** (October 29, 2026). Stepping to a month
    (Previous / Next) reads it as of today when it is this month, its last day when it is past,
    its 1st only when it is still to come (`engine/bridge.monthViewAsOf`); never the 1st of a
    month that has begun, which left every entry after the 1st out of Budget (Needs read $0.00
    for the same month). Budget and Money in & out step through it; Fixed vs flexible and the
    month review take whole months.
    `budget.test.tsx` "counts the whole of a past month…" · `engine.test.ts` "monthViewAsOf"
39. **A card statement is read as a card** (October 29, 2026). A PDF whose header says it is a
    card (minimum payment due, credit limit, payment due date, available credit, a card word),
    or one imported into a credit-card account, reads purchases as money out, payments and
    credits as money in and its balances as owed (below zero), so net worth and Credit habits
    never see a card as money the person has. Header words come only from lines that are not
    transactions, so a "VISA DEBIT" purchase never turns a checking statement into a card.
    `pdf-import.test.ts` "a credit-card statement without a running balance…", "a PDF going into
    a credit-card account…"
40. **A statement's balance is anchored on its true last row** (October 29, 2026). Whatever
    order a file lists its rows in (oldest first, newest first, several on one day), the
    balance taken from a running-balance column is the one after the last thing that happened:
    the order is read from the running balance, else from the dates (`importFlow.fileOrder`).
    A printed ending balance (OFX, a PDF's) still wins.
    `import-flow.test.tsx` "oldest first, newest first and the same day…"
47. **One merchant, one key, on the bank's own text** (October 29, 2026; owner: "NETFLIX,
    netflix, Netflix.com: they are all the same"). Every matcher of a merchant (bill and income
    detection, upcoming bills against entries, subscriptions and their kinds, Rename all like
    this and saved names, category rules and keywords) compares `fingerprint.merchant_key`
    (cleaned like a fingerprint, then "WWW.", ".COM" / ".NET" / ".ORG", a processor prefix
    before "*", a reference after it and number-only words dropped) of the entry's bank text,
    `db.bankText` (its `clean_description`, else its name for an entry typed by hand), never a
    name the person gave it: renaming "NETFLIX.COM" to anything keeps it on its bill (matched
    as paid, so not taken off twice), its subscription and its saved name. Editing a found bill's
    label keeps its payee; a category rule is made from the bank text. The fingerprint never
    changes, so re-imports stay idempotent.
    `merchant-matching.test.tsx` "renaming a bill's charges…", "rename all like this and a saved
    name…" · goldens `fingerprint.merchant_key`, `forecast.upcoming`
    "bank_text_and_bill_name_are_one_merchant", `recurring.detect`
    "one_payee_however_it_is_written"
48. **An upload never duplicates a linked row** (October 29, 2026). A statement row going into
    an account whose bank sync already wrote a row on the same date with the same amount and
    direction is "already in Qash · skipped", one file row for one synced row (two coffees that
    day, one synced, leave one new), exactly as a sync adopts an earlier upload in the other
    order (`importFlow.prepareRows`, `sync.uploadedTwin`).
    `merchant-matching.test.tsx` "synced first, then the statement…", "the statement first, then
    the sync…" · `linked-sync.test.tsx` "never counts an uploaded entry twice…"
49. **Pay and bills keep the days they are paid on** (October 29, 2026). Pay on two fixed days
    of the month, moved by weekends, is twice a month (`recurring.detect` `semimonthly` with
    its `days`), never every 2 weeks: "Use … as my pay" saves twice a month with those days, so
    $2,500 on the 15th and last day is $5,000 a month, not $5,416.67, and a twice-a-month bill is
    confirmed as one monthly bill per day. A month-based bill keeps its usual day (`day`, 31 =
    the last day) and every reader of a confirmed series passes it to `forecast.upcoming`
    (`useRecurring.seriesInput`), so rent on the 31st is Feb 28 and then Mar 31, never Mar 28;
    a bill confirmed before this reads its day once from its own charges (the same rule) and
    a next date that drifted to the 28th moves back onto it (`useRecurring.backfillSeriesDays`).
    `merchant-matching.test.tsx` "pay on the 15th and the last day…", "a twice-a-month bill…",
    "rent on the 30th, 31st and 31st…", "reads its day once from its own charges…" · goldens `recurring.detect` "twice_a_month_*",
    "true_every_two_weeks_stays_every_two_weeks", "rent_on_the_last_day_keeps_day_31"
50. **A keyword is a whole word, and the longest one wins** (October 29, 2026). One rule decides
    which word counts, for category rules and keywords and for subscription kinds (the person's
    own words first, then the table; `recurring.longest_word`): a whole word
    (`recurring.contains_word`), in the cleaned text or its merchant key, the longest match
    winning, ties by order: UBER EATS is dining wherever
    UBER sits in the table, RENT never hits PARENT or ENTERPRISE RENTALS and SHELL never hits
    SHELLS SEAFOOD. The screens that move entries along with a new rule (the entry editor's
    "Always put…", Sort your spending) ask the engine the same question (`bridge.matchesRule`).
    `services/rules/tests/test_keywords.py` "every keyword reaches its own category", "no keyword
    hits inside another word", "every kind word reaches its own kind" ·
    `merchant-matching.test.tsx` "an import sorts UBER EATS…" · goldens `categorize.match`,
    `recurring.subscription_check` "longest_kind_word_wins_ties_by_order",
    "longest_own_word_wins_and_own_words_come_first"
51. **Only a whole month is history** (owner decision, October 29, 2026). Statements rarely
    start on the 1st: two days of September are September's own numbers, never "September".
    The coverage start (`data/coverage.ts`: the earliest statement period start or first entry,
    over all accounts) must be on or before a month's 1st for that month to be the month before,
    part of an average a month, "usual" or a seasonal month, and on or before a week's first day
    for the recap's week before; a partial month is shown and never compared ("First full month
    here, nothing to compare yet"). Every reader takes the same helper: `useMonthTotals`
    (`previousPartial`), `useRangeTotals` (`average`, the period before), `useFixedFlexible`
    (`compared`, the kept-rate bars), Budget's Start from last month, `useWeekTotals`, and the
    rules `insights.vs_usual` / `insights.seasonal` (`history_from`).
    `money.test.tsx` "never compares with a month the data only partly covers…",
    `insights.test.tsx` "two days of a first month are never usual…", `ranges.test.tsx`,
    `month-review.test.tsx` "never sets October against two days of September…",
    `recap.test.tsx` "never compares with a week the data only partly covers…" · goldens
    `insights.vs_usual` "two_days_of_a_month_are_not_usual", "a_partial_first_month_never_lowers_usual",
    `insights.seasonal` "a_partly_covered_month_is_not_history"
52. **Everyday spending on a schedule is never a bill** (owner decision, October 29, 2026). A
    weekly or every-2-weeks run of money out mostly in an everyday category (config/insights.yaml
    `regular_spending`, or the person's own list in `settings` `bills.regular_categories`) is
    shown as regular spending and never confirmed as it is (`useRecurring.isRegularSpending`;
    `confirmSuggestion` refuses one); the person's own call per merchant (`bills.regular_calls`:
    This is a bill / This is regular spending) always wins, and regular never keeps a bill or
    an `is_recurring` mark (`billToRegular` removes it). So its charges never
    become `is_recurring`, fixed or left out of typical daily spending; Home's Confirm all takes
    monthly-or-longer bills only (`inConfirmAll`). Income runs are always offered.
    `home-visual.test.tsx` "weekly groceries, takeout and gas are regular spending…", "the
    person's everyday categories and their own call decide…", "This is a bill confirms Trader
    Joe's…" · `e2e/regular-bills.spec.ts"
53. **Safe to spend looks through the next whole pay period** (owner decision, October 29,
    2026). With two paydays ahead, the window ends the day before the payday after next, so a
    payday two days away never makes the whole balance spendable in two days; one payday known
    keeps the day before it, none keeps the forecast's days. The rule picks the window
    (`insights.safe_to_spend` `paydays`, out `window` and `payday`) and every screen's words follow
    it (`SafeToSpendLine.safeWindowText`, Home, Insights). `insights.test.tsx` "shows safe to
    spend through the next pay period…" · goldens `insights.safe_to_spend`
    "payday_in_two_days_looks_through_the_next_pay_period", "one_payday_known_ends_the_day_before_it".
    A forecast is read only for a day it covers: one made for another day shows nothing until
    it is redone, and a rule's refusal shows nothing rather than escaping (November 10, 2026;
    `safe-to-spend-stale.test.tsx`).
80. **A burst never stalls the API, and a request's database cost doesn't grow with the
    number of people** (October 31, 2026; found by the load tests of October 31 and November 9, 2026). At
    most `STACKD_MAX_IN_FLIGHT` requests run inside the app at once (`app/request_gate.py`); the
    rest wait their turn holding no connection or thread, and one that waits past
    `queue_wait_seconds` is told 503 `busy`. The pool has two connections for each request let
    in, so a request inside never waits on it. Before, 200 requests at once had every thread
    waiting on the pool and every connection on a thread: the API sat idle until 500s. Every
    signed-in request reads its session, account and passkey in one query
    (`sessions.load_signed_in`); the alert schedule costs the same queries for 10 items or 300;
    the Founding count reads only Founding rows (`ix_subscriptions_founding`).
    `test_request_gate.py` · `test_request_cost.py`

83. **A screen that is gone takes no late answer** (November 10, 2026; CI failed now and then
    with "window is not defined" when a split screen's refresh answered after its test ended).
    A hook that awaits the server and then sets state checks first that it is still on screen
    (`useSplits` keeps a mounted ref; `useSplitGroup` treats leaving as a newer refresh; effects
    use an `alive` flag). `apps/web/tests/unit/splits-unmount.test.tsx` holds the answer,
    unmounts, removes `window` as teardown does, then answers.
84. **The passkey opens the backup, in a real browser** (November 10, 2026; found by the backup
    journey). The PRF salt reaches `navigator.credentials.get` as bytes (`withPrfBytes` in
    `features/security/webauthn.ts`; the server's JSON carries it as text, which every browser
    refuses, so turning backup on had fallen back to the recovery key alone), and registration
    asks for PRF (`extensions.prf` on the options), which a security key turns on only at
    creation. The unit tests fake the passkey library, so the browser's own rules are checked
    in Chrome: `passkey-prf.test.ts` · `test_backup.py::test_registration_asks_for_prf…` ·
    `e2e/backup.spec.ts`.
85. **A stored moment is shown as this device's day** (November 10, 2026; found by the insights
    journey: "last import Nov 11" on the evening of Nov 10 in Chicago). A timestamp becomes a
    calendar day through `lib/format.ts` `dayOf` (the device's own calendar), never its first
    ten letters, which are the UTC day. `text-and-dates.test.ts` fails on `…_at.slice(0, 10)`
    anywhere in the app.
86. **A receipt photo belongs to a saved entry** (November 10, 2026; found by the receipts
    journey). A photo attached while adding an entry that is never saved, or replaced before
    saving, is deleted when the screen closes (`AddEntrySheet` → `dropUnsavedReceipts`), and
    each open sweeps any no entry took within a day (`purgeExpiredReceipts`), so it is never
    kept, exported or counted in Delete all. `receipts.test.tsx` "a photo on an entry that was
    never saved…" · `e2e/receipts.spec.ts`.
87. **An organizer leaving never changes a split group** (November 10, 2026; S.6). Corrections,
    deletions, approvals and the group's settings live in the organizer's ledger, so every
    device reads the organizer's, or while nobody runs the group the previous organizer's
    (`split_groups.previous_organizer_member_id`, `useSplits.authorityOf`). Run this group copies
    them into the new organizer's ledger before the server switches (`ledger.takeOverLedger`),
    and a payment the new organizer copied is no longer a claim. `splits-round2.test.ts` "leaves
    every device showing the same group…" · `splits-screens.test.tsx` "an organizer who left…" ·
    `test_splits.py::test_devices_are_told_whose_corrections_stood…` ·
    `e2e/splits-round2.spec.ts`.
88. **A split ledger page stays readable to every build** (November 10, 2026; S.7). A page's
    settlement rows keep their 8 fields; what S.7 added (a payment's note and undo, a dispute's
    note) travels in fields an older build ignores (`x`, `d`), and a page holding only a note is
    still written. An undone payment moves nobody, is listed as undone, and its spending entry
    is deleted with a tombstone. `splits-s7.test.ts` · `splits-screens.test.tsx` "a payment's
    note shows in History…" · `splits-guests.test.tsx` "disputes a bill…".
89. **A link is read every time it opens, not only the first** (November 13, 2026). A screen that
    takes what it needs from a link's `#` part (the split invite's `#t=…&k=…`) reads it again
    when a second link opens in the same window and only the part after `#` changes (an
    installed app on Android can do that), and starts over from the new link; the old link's
    answer is never shown for the new one. Found by the negative split journey. A screen that
    reads its link on every render (the household join) holds already.
    `splits-guests.test.tsx` "a second invite link opened in the same window…" ·
    `e2e/splits-negative.spec.ts`.
90. **Every way of making a goal checks the plan's places first** (November 14, 2026). The jar
    builder, starting a challenge and joining one all ask `hasRoomForGoal` before anything is
    made or sent, and with every place taken show the same "Plan limit" card; a challenge's
    jar takes a place like any other. Before this, a challenge started or joined on a full plan
    went through and its own jar landed past the cap, read-only, so nothing could be logged in
    it. A jar past the cap is read-only throughout: no deposit, no pausing, no moving money
    out. Found by the goals journey. A deposit of $0 is refused too (a payoff balance may be 0).
    `groups.test.tsx` "A challenge takes a place on the plan" · `billing.test.tsx` "Free caps
    jars at 2…" · `goals.test.tsx` "builds a jar…" · `e2e/goals.spec.ts`.

## Accounts and money on the server

12. **Every deletion path locks the person before their plans**, the order every Stripe webhook
    uses (`deletion._lock_person`, `stripe_billing._lock_person`); one account failing never stops
    a purge batch. A deletion Stripe couldn't be told about is retried within the hour and
    refunded as of the deletion day; a charge made after it is refunded in full.
    A refund that can never be paid (the payment was disputed meanwhile) is dropped, never
    retried for ever, and the hourly settle picks up only what still has something to do.
    Stripe not answering at all (a dropped connection, a timeout) is the same outage as a 5xx.
    A Founding payment that lands after the deletion is refunded in full and grants nothing.
    Every per-account job (purge, settle, plan lifecycle) runs each account in its own
    savepoint: one failing never undoes or re-sends another's.
    `test_billing.py` "the purge takes the person before their plans…", "one account failing in
    the purge…" · `test_billing_hardening.py` "a founding payment disputed after its deletion…" · `test_billing_change.py` "deleting while Stripe is down…", "a late retry still
    refunds as of the day…", "a renewal charged after the deletion…", "deleting while Stripe
    cannot be reached…", "one account Stripe cannot reach…", "a disputed plan deleted is
    settled once…" · `test_founding_cap.py` · `test_trials.py` "one account failing never
    undoes or resends…"
13. **A webhook delivered twice, late or out of order changes nothing more; a refund is paid once.**
    Stripe dates events to the second, so two in the same second are settled by reading the
    subscription from Stripe, never by which arrived last. A plan starts only once its money
    has arrived, and a payment that failed stays failed, whatever order its events come in.
    A checkout completion never stamps the row's newest event (it isn't the subscription's own),
    and a genuine event signed during a secret roll (two v1 values) is accepted.
    The store proofs follow the same rule: an older signed Apple transaction never overrides a
    newer one, a Play token is checked against its pattern before it goes into a URL, and a
    proof that belongs to another account is refused (409), never quietly applied.
    `test_billing.py` "a signature header with several v1 values…" ·
    `test_billing_fixes.py` "an old apple transaction…", "a play token outside the pattern…",
    "a proof already linked to another account…" ·
    `test_billing_hardening.py` "a subscription created dated before its checkout…"
    `test_billing_hardening.py` "a late checkout completion…", "events in order…", "a founding
    refund is paid once…", "two events in the same second apply what Stripe holds now", "a failed first bank payment delivered before its checkout…", "a bank-funded subscription announced before its checkout…"
14. **A limit has one count, read the same way everywhere, and is taken under a lock.** The
    Founding places shown on the pricing page are the ones the webhook will grant; the count and
    the row that takes a place happen under one lock for the offer.
    The same for every count-then-write on the server: bank links against `bank_links_max` and
    a link session finished once (`linking.finish` locks the person, then the session), and the
    last passkey (removal locks the person before counting).
    Never two plans at once: while a first bank payment clears (or a Founding place is held),
    or beside a live App Store / Google Play plan, checkout answers 409 and the Plan screen
    says why (one helper, `entitlements.payment_pending`, for both).
    `test_billing_fixes.py` "no second purchase while…", "web checkout refuses beside a live
    store plan" · `billing.test.tsx` "a bank payment still clearing…" ·
    `test_billing_hardening.py` "a failed bank payment never shrinks the cap…", "two buyers
    paying for the last place at once…" · `test_linking.py` "two finishes of one session…",
    "two sessions with one place left…" · `test_auth.py` "two removals at once…"
15. **Every access state says what is true and has a way forward.** Paused only while a dispute
    is open (it can come back); a lost one is `ended`, open and never closed for it, as the terms
    say; lapsed closes after the grace period with emails that never invite a blocked inbox to
    buy. Every state the app gates (`AccessGate.accessRoutes`, one table) can always reach
    deletion, and every state that may buy can reach the plans: someone signing up again with an
    inbox whose trial was used (`choose` with `trial_used`) is told so on /start and led to the
    plans, and the offer to bring kept data back is made there too (October 28, 2026). A plan
    whose money never arrived (a failed first bank payment, a Founding place given back) never
    started, so it never ended: the account stays where it was, its trial still on offer.
    Founding ends with its term, with the same notes as any plan's end.
    `test_billing_hardening.py` "a lost dispute ends the plan but the account stays open…", "a
    fraud refund lapses with honest notes…" · `trials.test.tsx` "a lost dispute ends the plan…",
    "every access state reaches what it may…", "a returning person whose trial was used…" ·
    `test_trials.py` "signing up again says the trial was used…" · `e2e/returning.spec.ts` ·
    `test_billing_fixes.py` "a failed first bank payment keeps the trial…", "founding ends
    with its term…", "receipts stay reachable after a plan ends"
16. **Every route needs a session unless it is public on purpose, and someone else's row is 404.**
    `tests/security/test_route_guards.py` · `tests/authz/`
17. **A purchase block follows the person.** After a lost dispute or a fraud refund, every
    inbox the person bought with can't buy again: across an email change, a deletion and the
    purge (found through their purchase records). A card or bank block Stripe couldn't take is
    said to the admins, never silent.
    `test_purchase_blocks.py` · `test_billing_hardening.py` "after a lost dispute the inbox and
    card cannot buy again…"
19. **Every permanent erasure leaves a record that outlives it.** The purge writes one audit row
    (`delete_completed`, `user:<id>`, no person and no IP) for each account it erases, and none
    for an account it keeps; every audit action in the closed set is one the server writes.
    `test_account.py` "the purge is audited…" · `tests/security/test_audit.py`
23. **A deleted account hears nothing more.** Deletion switches off every push subscription
    (browser and native) and drops unsent alerts; the dispatcher and the recap scheduler skip
    deleted accounts even if a row slips in. The plan-ended closing email is the one exception,
    sent by the job that closed it.
    `test_notifications.py` "a deleted account gets no pushes…"
26. **The auto-lock counts only what the person does** (owner decision, October 28, 2026). A
    call the app makes on its own (backup and household sync, the linked-bank pull, the alert
    schedule and its reads, entitlements, the server queue, the lock itself) goes through
    `data/api.ts` `backgroundApi` / `clientFor(true)` and carries `X-Qash-Background: 1`;
    `principal.counts_as_activity` never touches the session for it, nor for a request the
    browser marks as from another site (`Sec-Fetch-Site` present and not `same-origin`) or a
    page load (`Sec-Fetch-Mode: navigate`). When the screen locks, `POST /api/auth/lock` locks
    the session on the server (`sessions.locked_at`) until the next passkey check. A new timer,
    sync or refresh uses the background client; a call made for a tap or an opened screen stays
    on `api`.
    `test_activity_lock.py` · `background-calls.test.tsx`
27. **A request is answered once.** A Link with your phone request is approved or denied once,
    then closed: a second answer, or one after it expired, is 409 and changes nothing (the row,
    the audit log, the computer's sign-in). Each Founding reminder (30, 7 and 1 day before, and
    the day it ends) goes out once, stamped in the same savepoint that sends it.
    `test_device_link.py` "each request is answered once" · `link-device.test.tsx` ·
    `test_founding_reminders.py`

31. **An older build keeps running on a newer database** (October 29, 2026). A deploy runs the
    migrations as the new API starts; if the new version then does not go live, the old one must
    still start and report ready. Every migration stays backward compatible for one release
    (add tables, nullable columns and wider CHECKs; drop or rename only one release later), and
    `stackd-api migrate` and `/health/ready` treat a revision this build does not know as newer,
    not as an error. Found when deployment 85 migrated to 0036, Lightsail gave up waiting, and the
    old API crashed at every restart until the deploy was re-run.
    `test_health.py` "a newer database keeps this build ready and starting"
32. **A count or a single use holds when requests arrive at once** (October 29, 2026). A code's
    wrong attempts, its consumption, and a passkey challenge's consumption are read under a row
    lock (`SELECT … FOR UPDATE`) and written in the same transaction, so twelve guesses sent
    together lock the address after the fifth, the `CODES_LOCKED` alert goes once, and one code
    or one signed passkey answer passes once. The public deletion page checks codes with no
    passkey, so a lost count there was an account deleted by guessing. A new attempt counter or
    one-time token is read with the lock, and its test sends the requests in parallel.
    `test_otp_concurrency.py`
33. **What was sent is recorded as it goes** (October 29, 2026). A job that sends (the alert
    dispatcher's pushes and emails, the weekly recap, the plan-lifecycle emails and pushes)
    commits each send with its log row or stamp at once and handles each person on their own:
    a failure later in the run, or for someone else, is reported (`ops_alerts`) and never makes
    the next run send it again. Found when one failure rolled back a whole minute's log rows.
    `test_alert_delivery_once.py` · `test_founding_reminders.py`
34. **An alert that was skipped can come back; one that was sent never does** (October 29, 2026).
    A key skipped while its type was off (or alerts were paused) is scheduled again when the
    device or the server registers it for a time still ahead; a key in `notification_log` is
    never scheduled again.
    `test_alert_delivery_once.py` "a skipped alert comes back…"
44. **A phone's approval signs a computer in; it is never a passkey check on the computer**
    (owner decision, October 29, 2026). A Link with your phone session opens unlocked
    (`sessions.link_unlocked_at`) with `passkey_verified_at` empty, so every `require_step_up`
    route (and adding a passkey) answers `step_up_required` until the computer itself passes a
    passkey check; the assertion options leave the browser's "use a phone" choice open (no
    transports, no platform hint). Found when the phone's check stood in for the computer's and
    a phished approval had five minutes to add a passkey, change the email or delete the account.
    `test_device_link.py` "a linked computer opens unlocked with no step-up credit…", "assertion
    options leave the phone option open" · `passkey-here-offer.test.tsx`
45. **Removed is not left** (October 29, 2026). The owner removing a member stamps
    `group_members.removed_at`; such a member gets 403 `removed` on lookup and join with the old
    code or a new one, and the app says so plainly. Someone who left may rejoin. Found when a
    removal set the same stamp as leaving and a join reopened it with the unchanged code.
    `test_group_joins.py` · `groups.test.tsx` "someone the owner removed…"
46. **A join is counted and written under the person's lock, then the group's** (October 29,
    2026), like the household's joins (invariant 14). Two joins at once never pass Free's one
    challenge; two joins of the same group at once both answer the one membership (200), never a
    500 from the unique constraint. Leave and removal take the same locks.
    `test_group_joins.py` (parallel requests against Postgres)

41. **Never two plans, however many pages were open** (October 29, 2026). The checkout's 409s
    hold when a page is paid too: every payment page closes after 31 minutes, opening one closes
    the person's others first, and a paid page (or a subscription announced before its checkout)
    that would make a second live plan is ended at Stripe and refunded in full, once, while the
    plan bought first stays. One helper (`entitlements.purchase_conflict`) answers both.
    `test_billing_oct29.py` "every payment page closes…", "opening a payment page closes…", "a
    second paid page is ended and refunded…", "a second subscription announced before…", "a
    second plan paid by bank…", "a founding payment beside a renewing plan…"
42. **A dispute pauses only the plan it paid for, and nothing is collected meanwhile**
    (owner decision, October 29, 2026). The charge is followed to its invoice and subscription;
    Stripe's collection for it is paused while the dispute is open, resumed if it is won, and
    the plan ends if it is lost, whichever order the dispute and the checkout arrive in.
    `test_billing_oct29.py` "a dispute pauses collection…", "a lost dispute pauses first…", "a
    dispute on an older plan's charge…", "a dispute that lands before the checkout…"
43. **A refund promised on deletion is recorded as paid only once it is paid** (October 29,
    2026). While a bank payment is clearing the amount stays due, the settle and the purge wait,
    and it is refunded against that payment when it arrives; a first payment still clearing
    (the plan never started) comes back whole, with no fee, and the Delete account screen says
    that same amount (owner decision, October 29, 2026). A payment that arrives for a deleted
    account grants nothing.
    `test_billing_oct29.py` "deleting while a yearly bank payment clears…", "a founding bank
    payment clearing at the deletion…", "a bank payment that fails after the deletion…", "a
    page paid after the deletion…"
54. **A household of two is one plan** (owner decision, October 29, 2026). While the holder's
    plan is live the partner is covered by it (`access.shared`): no trial clock, card ask,
    lockout or reminders of their own, nothing to buy. When it ends it ends for both, with the
    same notices and the same 7 days, and both close in one run; a dispute pauses both and closes
    neither. Whoever subscribes in the 7 days holds it for both. Leaving or deleting never ends
    the holder's plan; whoever it covered gets their own 7 days and an email. The holder may be
    either person: the owner covered by the partner's plan is covered exactly as the partner
    would be (October 29, 2026). One rule (`entitlements.household_plan`, invariant 67)
    answers it; the cover is read before a deletion ends any billing.
    `test_household_one_plan.py` · `test_household_matrix.py` · `household-plan.test.tsx` "an
    invite opens before any trial…"
55. **Shared jars travel soon** (October 29, 2026). A change to a shared jar, by any path, is
    published 2 s after the last change, not on the next 2-minute round; the app pulls on
    returning to the foreground and every 15 s while shared jars are on screen.
    `household-plan.test.tsx` "a deposit into a shared jar is published within seconds…",
    "pulls on coming back to the foreground…"
56. **An ended challenge is over** (October 29, 2026). Past its last day nobody new can look it
    up or join (409 `ended`), its screen says Ended with the final board and no deposit,
    check-in or invite, and its jar no longer holds a place on the plan. One helper on the
    device (`challengeEnded`) answers the cap, the jar's screen and the lists. Its final board
    never changes after that either (invariant 71).
    `test_group_ended.py` (all five types) · `challenge-ended.test.tsx`
71. **A challenge counts only its own period, and its final board never changes** (October 29,
    2026; the owner opened an October dining diet on November 3: the device measured November's
    spending as "this month", posted a near-100% figure to the board and could stamp
    `reached_at` after the end, and Move money was still live on the ended jar). The server
    takes a percentage only from the moment the first day begins anywhere until the last day is
    over everywhere (409 `not_started` / `ended` otherwise, nothing on the board changed). On
    the device one helper, `challengeOpen` (first day through last, `challengeWindow.ts`),
    answers the screen, the posts and every write: progress is measured over the challenge's
    own dates, nothing is posted outside them, a 409 drops the queued post, and `addGoalEvent`
    refuses a challenge jar's event outside them (the goal screen, Move money both ways, Home's
    set aside and catch-up). Once it is over everywhere (the same one moment, `_over_from`)
    the result is final (owner decision, October 29, 2026; `GroupDetail.result_final`): leaving takes the challenge off the leaver's
    own list only, their standing and their What helped answer stay on everyone else's board,
    and the owner can't remove anyone (409 `ended`); the app says "Remove from my list". What
    helped opens for everyone at that same moment (`_helped_open` reads `_ended`, never midnight
    UTC), and a monthly challenge can only be made for a month that overlaps today − 1 to today
    + 31, the other kinds' start window (422 `month_out_of_range`), so none is born ended.
    `test_group_matrix.py` (five types × five moments, leave and removal included) · `challenge-window.test.tsx` (the same
    on the device, and Home's set-aside tap)
72. **A connection being removed stays removed until it is revoked** (October 29, 2026; a bank
    disconnected while Plaid was down came back when its next ITEM webhook set the status, rejoined
    the list and `bank_links_max`, and its token was never revoked, since `revoke-links` retries
    only `revoke_pending`). `revoke_pending` is terminal for webhooks, sync, card reads and
    relink; only a revoke that succeeds ends it, by deleting the row. Every status change once a
    connection exists goes through `linking/status.set_status`, a conditional update, so a write
    that started before a Disconnect committed can't undo it either. A sync, card read or relink
    reads its row again, locked, after waiting on Plaid (`_still_live`): if a Disconnect's revoke
    deleted it or marked it meanwhile, the call answers 404 and writes nothing, never 500.
    `test_linking_states.py` (every status × every webhook code, sync, cards, relink and
    Disconnect, then the job; a sync under way when the Disconnect lands)
60. **A webhook that fails on our side is delivered again, and someone hears of it** (October
    29, 2026; a won dispute's closing event answered 400 when Stripe refused the first resume
    of collection, the plan stayed paused, nobody was told, and the same event sent again
    worked). Every webhook (Stripe, Apple, Google, Plaid) answers 400 only when the sender's
    request is wrong (a bad signature or payload, a purchase the store doesn't know); a failure
    on our side (Stripe or Play busy or down, billing not configured, a database error, a bug)
    answers 5xx with nothing of the attempt kept, the event id included, so the retry applies it
    in full. Each failure is logged with the event id, type and error code (Stripe's status and
    code, never its message); our own failures are also reported through `ops_alerts` as
    `<source>_webhook_failed`, while a refused request is logged only, never emailed (owner
    decision, October 29, 2026; `app/webhooks/failures.py`). Pausing or resuming collection is safe to repeat: a
    subscription already as asked, or ended, is done, not a failure.
    `test_webhook_failures.py`
61. **The refund on the Delete account screen says only what is true of it** (October 29,
    2026; a first bank payment still clearing showed $65.00 beside a fee line and "It's the
    credit on your account" while all $65 came back). `GET /api/billing/credit` carries
    `refund_kind` (`deletion.refund_preview`): clearing (all of it once the bank payment clears:
    no fee, no credit, no month kept), founding, unused (a yearly plan's months), credit (only
    the account's credit), mixed, none; the screen picks its lines from it and names a fee only
    when one comes off.
    `test_billing_oct29.py` "deleting while a yearly bank payment clears…", `test_billing_change.py`
    (yearly, monthly, Founding), `test_billing_hardening.py` (disputed) · `billing.test.tsx`
    "a first bank payment still clearing…", "a monthly plan's refund is its credit…",
    "Founding's refund…", "nothing to refund…"
67. **A household's plan has one rule, and what is shown is what applies** (October 29, 2026;
    the owner's test of #53 found four paths deciding it on their own). `household_plan`
    decides, for either person, who holds the plan, the state (subscribed, trial, paused,
    lapsed, ended) with its dates, and whether they are covered; `access`, `effective_plan`
    (so the limits, `require_feature`, `check_limit` and the shared jars' owner check),
    checkout's and the webhook's `purchase_conflict`, a plan change, joining, leaving,
    deletion and the plan job all ask it, and nothing else does. The limits applied are always
    the plan shown: a covered person who also pays for Private has the household's Connected,
    and an owner paying Private beside a partner paying Connected is covered by the partner's.
    There is one holder: a paid plan first (the owner's, then the partner's), else the owner's
    trial; the other is covered even when paying for a plan with household too, and is told
    they can stop it. The Leave sheet says what each person keeps from the same rule
    (`GET /api/household/leave/preview`, `leave_outcome`).
    `test_household_matrix.py` (holder owner / partner × 15 plan states, both people) ·
    `test_household_one_rule.py` "a covered person paying Private…", "an owner paying
    Private…" · `household-plan.test.tsx` "a holder whose plan ended…"
68. **Nobody is closed without the ended email for their end, nor during a dispute**
    (October 29, 2026; the owner covered by the partner's plan got their own old end back, so
    the next hourly run closed them with no email, and was never shown paused). Both people's
    end is the end of the plan that held the household after it became two, with the same 7
    days; a dispute on it pauses both; and the plan job closes an account only once the ended
    email for that same end has gone. A household that splits (a leave, a deletion, one
    closing alone) keeps what each member had (`household_split`, read before any billing ends):
    one lapsed with it keeps the same end and the same 7 days (never a fresh trial), one paused
    with it stays paused for that dispute (`users.household_paused_by`, migration 0040) until it
    closes, then has 7 days from the close. The 7 days are 7 × 24 hours in UTC (`grace_end`).
    When the holder loses a dispute, the one it covered gets
    "The plan that covered you has ended" (7 days, or download), never a word about the dispute.
    `test_household_one_rule.py` "the owner covered by the partner's plan…", "…disputed plan…",
    "after the holder loses a dispute…", "d1 …", "l6 …" · `test_household_matrix.py` "a split in
    the seven days…", "a split during a dispute…", "one closing alone…"
    · `test_household_matrix.py`
69. **Losing the cover while the holder's plan carries on starts one's own 7 days, with
    notice** (October 29, 2026; a holder switching down dropped the partner silently, with a
    fresh trial on offer). Leaving, deleting, and switching to a plan without household (in
    the app, at Stripe, or in a store) all go through `end_lost_cover`: the one no longer
    covered gets `household_cover_ended_at`, the "no longer covers you" email and 7 days,
    never a new trial; the change sheet tells the holder first, by the partner's name.
    `test_household_one_rule.py` "switching down gives the partner…" · `test_household_matrix.py`
    "switched_down"
70. **A household never pays twice** (October 29, 2026). While the household's plan covers a
    person, `purchase_conflict` answers `household_covered`: checkout refuses, and a page paid
    anyway (opened before joining) is ended at Stripe and refunded in full, once, with the plain
    email (invariant 41's path). Joining closes the joiner's open payment pages. Someone who
    pays for a renewing plan of their own is asked before joining whether to stop it at the end
    of its paid period (`you_pay`); nothing stops without their tap and the ticked "If you
    cancel" sheet, whose lines say the household's plan covers them next (owner decision,
    October 29, 2026).
    `test_household_one_rule.py` "a page paid after joining…", "the invite says when the joiner
    pays…", "a covered person stops their own plan…" · `household-plan.test.tsx` "asks before
    joining…", "Keep mine joins…", "the Plan screen says the household covers them…"

77. **Only the organizer changes a group's money, on every device** (November 8, 2026). The
   server can't read a bill, so every device merges a group's ledger the same way and ignores
   an edit, delete, split change, people change or leftover-cent choice not written by the
   organizer's own blob; a bill counts only when its id was issued by the server (the daily
   limit). An approved bill counts as the organizer approved it (the organizer's device pins
   its copy), so its author can't change it later; a bill or payment that doesn't add up, isn't
   whole cents, is past $100 million or is the wrong shape is left out, and a repeat with too
   many dates counts once, so one ledger can never change or stop everyone's view (November 9,
   2026). A member's ledger is a head and one page a month (chunk S.5, November 9, 2026); every
   device puts the pages back together the same way (a later month's copy wins), a change is
   written back on the page it came from and anything new on the newest page, and a broken page
   reads as bills every device leaves out, never as an error. Tests: `packages/rules`,
   `apps/web/tests/unit/splits-merge.test.ts`, `splits-negative.test.ts`, `splits-scale.test.ts`
   and `splits-screens.test.tsx` (an approved bill rewritten, a retried save reusing its id); the
   server's half in `services/api/tests/test_splits_negative.py` and `test_split_pages.py`.
78. **Nothing about a shared bill leaves a device readable** (November 8, 2026). Group and
   people names, bills, amounts, splits and payment handles travel only as ciphertext under the
   group key; tables, pushes, emails, logs and audit rows hold ids, counts and dates only, and a
   payment confirmation leaves only its warning version and time. A group's key travels only in
   the person's encrypted backup, never in the export; this device's handover key pair never
   leaves it (owner decision, November 9, 2026). Tests: the leak sweep's split step,
   `export-secrets.test.ts` and `services/api/tests/test_splits.py` (chunks S.2, S.3, S.5).
79. **Limits and blocks are the server's** (November 8, 2026). Bills per day, people per group,
   the 7-day single-use invite bound to one email, the 3-mistake double-check and the
   3-reporter block, the 20 groups organized and 20 joined at once (owner decision, November 9,
   2026) and a new ledger page only for the month around today are decided in
   `routers/splits.py` against `plans.yaml` and `rules_server/splits.yaml`, never by a device.
   Tests: `services/api/tests/test_splits.py`, `test_split_pages.py`,
   `tests/authz/test_split_routes.py` (chunks S.2, S.5).
81. **Opening split groups costs the same however many people are in them** (November 9,
   2026; found by the split-bills load test: one 10-person group's list was 109–124 queries, a
   plan lookup for every member, and 5,000 people at once stalled the API). `GET /api/splits`
   reads members, people and open invites once for all the caller's groups
   (`splits._groups_out`), and asks the plan rule only about the people
   `entitlements.may_have_plan` names (a tester plan, any subscription row, a running trial, a
   household), each once per request (`splits._Plans`); everyone else is free. The rule itself
   still decides for anyone named, and a new way to hold a plan joins `may_have_plan` in the
   same change. `services/api/tests/test_split_cost.py`
82. **Two copies of the API never run the same job at the same moment** (November 10, 2026;
   owner decision to scale the API out to up to 3 nodes, each carrying the jobs container).
   `stackd-api jobs-loop` runs every job inside `cli.job_lock`, a Postgres advisory lock on a
   connection of its own; a node that finds a job locked skips that turn, and a node that dies
   frees its locks with its connection. Every job is written to be run again, so a run right
   after another's finds nothing left to do. `services/api/tests/test_jobs_once.py`

## Offline and the way in

35. **A call that never reaches the server is an answer, not a hang** (October 29, 2026). The
    API client turns a network failure into a status-0 response (`@stackd/api-client`), which
    `failureOf()` names `offline`; every pending state ends on it and a person-facing failure
    says "You're offline. Try again when connected." (`failureText`, `OFFLINE_MESSAGE`, the
    passkey ceremonies' `offline` error). Only a request its caller cancelled still throws.
    Found when Start trial with the network dropped stayed disabled for good.
    `api-client` `index.test.ts` "answers a network failure with status 0…" ·
    `offline-and-return.test.tsx` "Start trial with the network dropped…"
36. **The app opens with no network, locked, for the person last signed in here** (October 29,
    2026). A session check with no answer uses this device's last answer for a signed-in
    account (`lib/offlineSession.ts`), always locked; Unlock is a passkey check on the device
    alone (user verification, only the passkeys that unlocked this account here) and opens
    only what is stored on the device; the server session is untouched and is asked again on
    `online`. A drop later in a run keeps the server's last answer. Sign-out and a server
    "no session" forget it; Log out offline signs out on the server at the next open online.
    Found when the app opened offline stayed on a blank screen. No answer includes a gateway
    in front of the server answering 502 / 503 / 504 without our own error code (`api.ts`
    `unreachable`; `failureOf` makes it status 0, code `offline`), so every screen says
    offline, never that the bank's provider failed. Unlock always asks the server first and
    falls back to this device only when it can't be reached, and the server's `locked` answer
    clears the offline state, so a server that comes back never leaves a device-only unlock
    that locks again at the next call (November 29, 2026: found when the local API was
    stopped and restarted during the Connected test round).
    `offline-and-return.test.tsx` invariant 36 · `e2e/offline.spec.ts`
37. **Signing in ends where the link that started it pointed** (October 29, 2026). A path
    opened signed out (query and `#k=` fragment too) is kept in this tab's `sessionStorage`
    through Welcome, the email code or a passkey, passkey setup and the trial pick, then taken
    once (`lib/returnTo.ts`: only a path of this app, never a sign-in screen or another
    origin); the household key is never put in a query string or a request. Found when a
    challenge link landed on Home after sign-up.
    `offline-and-return.test.tsx` invariant 37 · `e2e/offline.spec.ts`
57. **A closed account is never offered a sign-in that can't work** (October 29, 2026). The
    server reports a closure once; the device's own record (`qash.kept_account`) carries it
    after that. The closure forgets the remembered account (`stackd.last_account`); while the
    record exists, every signed-out open of the app leads to `/kept` (download, erase, start
    again), Welcome shows "Your account closed on <date>. Your data is still on this device."
    in place of the passkey buttons, and no passkey message says "no passkey" for it. A second
    report of the same closure keeps the first date. Found when the second open after a
    closure offered "Continue with Touch ID" and then said "No Qash passkey on this device".
    `kept-and-storage.test.tsx` invariant 57 · `e2e/kept.spec.ts`
58. **A browser that may erase this device's data says so before it does** (October 29,
    2026). In an iPhone browser tab (not the Home Screen app, not a native shell) Home shows
    "Keep your data safe" from day 1 until the person adds the app to the Home Screen, turns on
    backup or downloads a copy (good for 30 days); elsewhere the export reminder
    (`shouldNudgeExport`) shows where the browser hasn't promised to keep the data and there
    is no backup. "Not now" quiets it for 3 days, but a gap of 5 days since the last open
    always shows it (`data/persist.ts` `storageRisk`). Found when an iPhone tab user could
    lose everything after 7 days unused with nothing said.
    `kept-and-storage.test.tsx` invariant 58
59. **A device transaction awaits only the database** (October 29, 2026). Inside
    `db.transaction(...)` nothing awaits the engine, the network, crypto or a timer: the
    worker answers in a later task, IndexedDB commits the transaction meanwhile, and the next
    write fails with "Transaction has already completed". Work out what needs the engine first,
    then write in one transaction. Found when "rename every entry like this" asked the engine
    for merchant keys inside its transaction.
    `transaction-scope.test.ts` (the engine answering a task later, as the worker does)

## What the screens say

63. **Turning push on always ends in words** (October 29, 2026). Every way the browser, the
    push service, the native shell or the network can refuse is an outcome of
    `subscribeToPush` (`blocked`, `denied`, `dismissed`, `push_failed`, `offline`,
    `not_saved`, `unsupported`, `unavailable`, `needs_home_screen`), never a throw or a wait
    without end (the service worker, the push service and the server each get 15 seconds; the browser's permission question has no limit, owner decision October 29, 2026); the "Stay on track"
    sheet says what happened and what to try (`pushOutcomeText`), offers Try again only where
    another tap can help, and never leaves a disabled button. Found when a Chrome private
    window refused push and the sheet stayed open saying nothing.
    `notifications.test.tsx` invariant 63 · `native-features.test.tsx` invariant 63
93. **Push on this device means this browser's own subscription, under the server's current
    key** (November 18, 2026). Me → Alerts says on or off from the subscription this browser
    holds (`pushSubscribe.pushOnHere`), never from the account's, so Turn off is offered only
    where it can turn something off; when push is on in another browser only, the card says
    so and offers Turn on. A subscription made under a VAPID key the server no longer uses is
    dropped (server and browser) and made again under the current key, both when turning on
    and on opening the app (`renewPushKey` in `AlertScheduleSync`, without asking again);
    nothing happens where push was never on. Found when Turn off did nothing in a Chrome
    private window, and when the VAPID keys were rotated.
    `push-this-browser.test.tsx` invariant 93
94. **A streak never shames and never leaves the device** (November 19, 2026). Streaks count
    whole weeks, Monday to Sunday, from the person's own data through the engine
    (`streaks.weekly`, `under_plan`, `sorted`, `on_time`); a missed week reads Fresh start
    (plain), keeps the best, and offers a rest week (2 per streak per quarter) or Start again;
    a paused week neither counts nor breaks; no push, email or red word is ever about a streak.
    A path step or milestone is reached once and keeps its first day (`streaks.path`,
    `streaks.milestones`, `settings` `path.reached` / `milestones.reached`); the first reading
    stamps what is already true without a celebration, and each later one celebrates once.
    Rest weeks, pauses and reached days are synced settings: they travel only inside the
    encrypted backup and no request carries them.
    Streaks count at most 4 years back and the best ever is kept, only ever raised (November
    20, 2026). Each week reads only its own days (Under plan) or its own bucket (Sorted), so five years of
    entries take milliseconds, not seconds (November 20, 2026).
    `golden/streaks.*` · `streaks.long.test.ts` · `test_streaks_long.py` · `streaks.test.tsx`
    invariant 94 · `streaks-negative.test.tsx` · `e2e/streaks.spec.ts` (with a second device
    restored from the backup)
95. **A saved push subscription the server can no longer open is dropped, not reported**
    (November 22, 2026). Subscriptions are sealed under a key derived from `STACKD_SECRET_KEY`;
    after that secret is rotated, the ones saved before it can't be opened (`InvalidToken`).
    `push.open_subscription` answers None for them and every sender (the dispatch job, the
    test push, recovery's pushes through it) revokes the row and carries on to the person's
    other devices, with no admin email, since nobody can do anything about it; the browser
    makes a fresh subscription on its next open (invariant 93). Found when the November 18
    rotation left old rows that failed every dispatch with `push_failed`.
    `test_notifications.py` invariant 95
96. **A bank's new accounts are offered, never added unasked** (November 23, 2026). Plaid's
    `NEW_ACCOUNTS_AVAILABLE` only marks the connection (`bank_connections.new_accounts_at`);
    nothing new is read until the person picks the accounts in Plaid's update mode with account
    selection (`POST /api/linking/{id}/add-accounts`: step-up and the recovery hold, the same
    item, never a second connection or fee). Finishing that trip clears the offer, audits and
    emails; leaving Plaid's page, Plaid failing, or a webhook that arrived after the trip began
    keeps it; Not now clears it until the next webhook; a revoked or removed connection is
    never offered or opened; another person's connection is 404. Sign in again neither asks
    for accounts nor clears the offer.
    `test_linking_new_accounts.py` · `test_linking_states.py` (new_accounts,
    add_accounts_finished) · `authz/test_linking_routes.py` · `linking.test.tsx` invariant 96 ·
    `e2e/linking.spec.ts`
97. **Whoever holds access can always take it away** (November 26, 2026; found by the
    Connected payments regression: a plan that ended, a payment on hold or a lost dispute locked
    the app to the plan, export and delete, so Linked banks couldn't open and the bank stayed
    readable by Qash until 60 days unused, against `DELETE /api/linking/{id}`'s promise that no
    one is stuck with a connection; the sibling check found Sign-in & security shut the same
    way, though every security email's "If it wasn't you" opens it). Linked banks and Sign-in &
    security open in every access state, split guests' included (`AccessGate.LAPSED_OPEN`,
    `GUEST_OPEN`, the choose list), Disconnect needs no plan, and a plan that doesn't read banks
    shows the plan limit with no Check button that could only fail.
    `linking.test.tsx` invariant 97 · `trials.test.tsx` (the access table) · `search.test.tsx` ·
    `e2e-payments/connected-linking.spec.ts` L9
98. **A live plan that doesn't link holds no bank connection, and says so first** (November
    26, 2026; owner decision the same day; hard constraint 3; found by the Connected payments
    regression: a Connected trial with a bank, then Private bought at checkout, kept the bank
    connected at Plaid, unread, until 60 days unused, while switching down said so and
    disconnected at once). One rule, `routers/linking.disconnect_for_plan`, called wherever a
    plan starts: switching down, a Stripe checkout once it is paid (a US bank payment only when
    it clears, never while it may still fail), and a live App Store or Google Play plan. Each
    connection is audited and revoked at Plaid, or marked `revoke_pending` when Plaid is down.
    "Before you subscribe" carries the switch-down sheet's line ("Private doesn't link banks:
    yours are disconnected now. Accounts and entries stay.") only when the person holds a
    connection (`CONSENT_VERSION` 2026-11-28). A plan that ends is not a plan that starts: a
    lapsed or paused account keeps its banks unread for a return (invariant 97 keeps
    Disconnect open).
    `test_billing_private_links.py` · `test_billing_change.py` ·
    `e2e-payments/connected-linking.spec.ts` L3, L4
99. **A trial costs at most one bank connection, and only while it runs** (November 28, 2026;
    owner decision the same day; found when asked whether a plan can be gamed: a fresh inbox
    gets a fresh 3-day Connected trial with no card, linked up to 3 banks, and kept them until
    the account closed 7 days later, each one a monthly Plaid fee). A Connected trial links
    `trials.connected.bank_links_max` (1) banks (`entitlements.limits_for_access`; a partner a
    household's trial covers reads the holder's trial, `_limits`). When a trial ends and the
    account never paid (`entitlements.ever_paid`: every purchase but one that never started; a
    bank payment still clearing counts), `stackd-api plan-lifecycle` revokes its banks
    (`_drop_trial_banks`: audited `bank_auto_revoked`, revoked at Plaid or `revoke_pending`),
    said the day before and in the ended email; an account that once paid keeps its banks
    unread for a return. Accounts that never paid linking more than
    `linking_alerts.unpaid_links_per_day` (20) banks in a day sends the admins one notice an
    hour (`ops_alerts.notice`, counts only). Linked banks says the trial's one bank and its end.
    `test_trial_links_past_due.py` · `linking.test.tsx` invariant 99
100. **A failed renewal keeps the plan 14 days at most** (November 28, 2026; owner decision the
    same day). `subscriptions.past_due_since` is the first failed payment, set and cleared in one
    place (a listener on `Subscription.status`), never restarted by a retry; past
    `past_due.days` (14) the row stops counting (`entitlements.past_due_over` in
    `active_subscription`, the end in `_ended_at`, so the 7 days and their emails follow), a new
    plan can't be bought beside it while Stripe still holds it (`already_subscribed`), and
    `plan-lifecycle` cancels it at Stripe (`_end_long_past_due`), whatever the Dashboard's retry
    settings say. Store plans get the same limit; their store ends them. The Plan screen says
    "payment failed, update your card by <date>" (`BillingOut.past_due_until`).
    `test_trial_links_past_due.py` · `billing.test.tsx` invariant 100
101. **A bill is what it charges now, and only while it runs** (November 29, 2026; found by the
    timeline evaluation: a subscription whose price rose more than 10% disappeared from Bills,
    Subscriptions and the forecast, rent rising 4% a year disappeared in its fourth year, and a
    car loan and a gym that had stopped years before were still suggested and forecast).
    `recurring.detect` keeps a run through one price change at the new price, and leaves out a
    run whose last charge is more than twice its interval's longest gap ago.
    `tests/golden/recurring.detect` (price_rise_*, rent_rising_for_years_stays_rent,
    a_bill_that_stopped_*, a_paycheck_that_stopped_*, one_missed_month_is_not_stopped,
    charges_all_over_the_place_are_not_a_bill) · `pnpm -C apps/web audit:timeline`
102. **A card paid in full is not debt** (November 29, 2026; owner decision the same day; found
    by the timeline evaluation: a card cleared every month was "Stalled" in the payoff plan,
    "Debt-free Dec 2038" on Home and the month review, and wore a red "Past due" beside "Paid in
    full"). `credit.carried` decides from the card's own entries and latest balance whether the
    last payment cleared its statement; the card sync keeps the answer on `card_details.carried`
    and `readPlanDebts` leaves a paid-in-full card out of every debt figure, with its reason. A
    paid statement is never Past due. Your path's "Debts gone" step leaves the same cards out of
    Net worth's owed total (November 30, 2026: it said "$350.00 left" while Debt payoff and What
    if said there was no debt); What if says "Your card is paid in full" instead of "Add a card".
    `tests/golden/credit.carried` · `linked-cards.test.tsx` (a card paid in full isn't debt; Your
    path and What if agree)
103. **Money moved to your own account elsewhere is asked about once, then never spending**
    (November 29, 2026; owner decision the same day; found by the timeline evaluation: $400 a
    month moved to savings at a bank that isn't linked has no other side to pair with, so it
    counted as spending and a saver read "Over" most months). A linked row whose words say
    transfer and that found no partner carries `entries.transfer_hint`; First look's Heads up asks
    "moved to savings?" for the biggest such merchant; Don't count it marks every past row with
    that merchant key a transfer and keeps the key in `settings` `transfer.always`, and the sync
    makes each future row like it a transfer; Undo reverses both. Found linking a real bank in
    production (November 30, 2026): Zelle pays people, so it is no longer a transfer word (it
    was asked about as "moved to savings?"); money to a brokerage (Fidelity, Vanguard, Schwab…)
    is, so it is asked about once; a payment to a card that isn't linked is Debt payoff and never
    asked; a card's CREDIT BALANCE REFUND pairs with the deposit it became.
    `linked-sync.test.tsx` (always a transfer; Zelle, a card elsewhere, the refund pair) ·
    `first-look.test.tsx` (moved to savings)
104. **A card's past months count from its own payments, marked estimated** (November 29, 2026;
    owner decision the same day; found by the timeline evaluation: a card linked with a year of
    history read "1 payment on time in a row"). A linked card's due day is its issuer's;
    `credit.habits` walks what was owed back from the first balance after a due date through the
    card's entries, only within the card's own entries (before them nothing is known, never
    missed), and counts those due dates in `estimated`; the streak line says "· estimated".
    `tests/golden/credit.habits/a_card_linked_today_walks_back_from_its_one_balance` ·
    `credit-habits.test.tsx` (a card linked today)
105. **Paying your own card is a transfer, never spending** (November 29, 2026; found testing
    Connected in the browser: "CREDIT CARD 3333 PAYMENT" $25 from savings counted as spending,
    and the card's side never showed a matching payment to pair with). The transfer words are
    matched against the merchant key too, so a reference number between them ("CARD 3333
    PAYMENT") no longer hides them (`categorize.match`, RULES_VERSION 0.53.0). A linked row whose
    words say transfer and that names the last four of one of the person's own cards
    (`transferRules.paysOwnCard`) becomes a transfer once pairing finds no other side; rows synced
    before are put right once (`markOwnCardPayments`, `settings` `transfer.own_cards_checked`),
    never a row the person sorted, and their undo stands. An unpaired transfer still takes its
    other side when it arrives later (`isTransferCandidate`). A run of payments to the person's
    own card is never offered as a bill, sorted or not (`useRecurring.paysOwnCardRows`).
    golden `categorize.match/a_card_payment_with_its_last_four_is_a_transfer_hint` ·
    `linked-sync.test.tsx` "a payment to my own linked card…", "…naming a card that isn't mine…",
    "rows synced before are put right once…" · `money-month.test.tsx` · `forecast.test.tsx`
    "a monthly payment to my own card is never offered as a bill"
106. **Linking a bank again never adds its history twice** (November 29, 2026; found testing
    Connected in the browser: 174 transactions counted twice after a bank was linked again).
    Disconnect keeps the accounts and entries but drops the bank's ids from the entries
    (`linking.unlinkAccounts`); linking the same bank again reuses the account (same type and
    last four) and the sync takes over any row without a bank id on the same day with the same
    amount and direction (`sync.uploadedTwin`), as it does for uploaded statements. Never a split
    part. `linked-sync.test.tsx` "disconnect, then link the same bank again…"
107. **A payment into a card is never income** (November 29, 2026; found testing Connected in
    the browser: "PAYMENT THANK YOU-MOBILE" +$2,835.80 on a linked card counted as income because
    the account it was paid from isn't linked). Money in on a credit card whose words the rules
    call a transfer is a transfer once pairing finds no other side (`sync.applySync`); rows synced
    before are put right once (`transferRules.markCardPaymentsIn`, `settings`
    `transfer.card_payments_in_checked`), never a row the person sorted, and their undo stands.
    When the other side is linked the two still pair. `linked-sync.test.tsx` "a payment into my
    card is a transfer, never income", "…still pairs with the checking side…", "payments into a
    card synced before are put right once"
108. **A bigger keyword table sorts what's still unsorted, once, and never what the person
    sorted** (November 29, 2026; owner: "yes go ahead", after testing Connected: rows that came
    before a merchant joined the table stayed unsorted for good). When the table changes
    (`KEYWORDS_STAMP`, FNV-1a over the built table), the device runs imported and linked rows with
    no category, not a transfer or a likely transfer and not a split part through the import's
    categoriser (the person's rules, then the table) once (`entries/resort.ts`, `settings`
    `categories.resorted_with`, on open in `DbProvider`). An entry typed by hand, a category the
    person chose, and a row they clear again are never changed. Since November 30, 2026 it also
    settles likely transfers already on the device by the new table: a row it no longer calls a
    transfer loses the question and is sorted, a card payment elsewhere becomes Debt payoff, and
    a row it now calls a transfer pairs with its recorded other side (`findTransferPartner`) or
    is asked about once; a row the person sorted or marked is never touched. `resort.test.ts`
109. **The app can always change or cancel a plan** (November 29, 2026; found testing billing in
    the browser: a subscription a Stripe Dashboard schedule controlled could not be cancelled, and
    the person only saw "Couldn't change your plan"). When Stripe refuses a change because a
    subscription schedule controls it, `stripe_billing._update_subscription` releases the
    schedule and tries once more (cancel, resume and every switch). `test_billing_cancel.py`
    "a subscription under a schedule is released, then cancelled"
110. **A day promised in an email is the person's own day** (November 29, 2026; found testing
    the household in the browser: leaving said "until Dec 6" on screen and the email said "stays
    open until December 7", the UTC day of an evening end in the US). `plan_lifecycle._day`
    prints every plan email's date in the time zone the person's alerts use (UTC when unset),
    as the consent lines already did (`consent_text.day`). Security alerts name UTC outright.
    `test_plan_end.py` "names the closing day in the person's own time zone"
111. **Work that outlives the database just stops** (November 29, 2026; found chasing CI's
    intermittent "DatabaseClosedError" after every test passed). The database closes on
    sign-out, deletion and between tests while a screen may still be saving. Every database
    read or write started without an `await` that someone handles (an effect, a background
    sync, a button's async handler, a loop like Confirm all) ends in `ignoreClosed`, so a closed
    database stops it quietly and any other error still surfaces. The CI case: First look's
    Confirm all kept confirming after its test ended, and the next test's setup closed the
    database under it. Tests wait for the work they start to finish.
    `first-look.test.tsx` / `home-visual.test.tsx` "Confirm all stopped by the database
    closing" · `closed-db-background.test.tsx` · `linked-sync-closed.test.tsx`
112. **Text from outside is never code, a link or a crash** (November 30, 2026; found attacking
    the local API as an outsider). A name others see is ordinary text in any language, never a
    link, markup, a control or an invisible character (`names.clean_name`, one rule for people
    and challenges); an email never links a person's name (a stored one that fails reads "A Qash
    member"); no request body carries NUL (`security/text_guard.py`, 422 `invalid_text`); the
    export's CSV never starts a cell with a formula character. Found as: a split invite email
    whose sender's name was `[Your bank is locked](https://…)` showed a Qash-coloured link to
    a stranger; "Sam\u0000" answered 500; a bank memo `=HYPERLINK(…)` ran in a spreadsheet.
    `test_names_and_text.py` · `settings-data.test.tsx` "never lets a spreadsheet run" ·
    `household.test.tsx` "a name with a link is refused"
113. **Saved is not spent** (November 30, 2026; owner: "agree on saved not spent", after linking
    a real bank showed money sent to invest counted as spending). Money out in a save-bucket
    category other than Debt payoff (Savings, Investing, Extra on loans, the person's own) is
    Saved: `toRuleEntry` passes `saved` (`countsAsSaved`), and `cashflow.month_totals`,
    `period_totals` and `series` report `saved_cents`, `spent_cents` = Out − Saved and
    `kept_cents` = In − Spent (RULES_VERSION 0.55.0). Every screen that says Kept reads
    `kept_cents` through `money/kept.ts`; Spent replaces Out; a month with saving adds "$X saved ·
    $Y left". Brokerage words are Investing, money out only, no longer transfer words, so a row
    asked about under the old table becomes Investing on the next resort. Debt payoff stays
    spending: it pays for what a card or loan bought. `money-month.test.tsx` "money saved counts
    apart from spent", `resort.test.ts`, golden `saved_counts_apart_from_spent`
114. **Check asks once, and only about what changes a month most** (November 30, 2026; owner:
    "ask a user to make corrections"). Money in & out's month view leads with Check
    (`money/CheckCard.tsx`, `money/check.ts`) when the month holds money out sorted into
    Investing (Saved / Spent; Spent moves the merchant's Investing rows to Other and adds a rule),
    a payment to a card Qash can't see (Spent, with Link beside it), or money back from a card
    paired as a transfer (Income / Not income; Income counts it in In as a refund and leaves the
    card's side out). Invest and card are asked once per merchant, a refund once per row; the
    answers live in `settings` `money.checked`. Select all, a tick per row, one Confirm, and a
    Confirm with nothing ticked says so. Also (same day, owner: "build the first look and one off
    amounts", "rent/mortgage ... separate the regular payment from the principal"): a Rent /
    mortgage payment asks Mortgage or Rent once per merchant, which names the category (the
    default is "Rent / mortgage"; the old default "Rent" is renamed only when the person never
    changed it), and Mortgage takes an optional extra to principal, below the payment, split off
    as Extra on loans on that payment and every later one from the lender (`settings`
    `housing.extra`, `applyHousingExtras`, once per payment); money out at least 3× the
    merchant's usual and $100 above it (the median of 2 or more charges in the 180 days before) asks Looks right
    or Edit once per row; and First look's Heads up says "N rows to check" for the last whole
    month, second after the transfer question. `check-card.test.tsx`
115. **Sorting says why, asks by merchant, and never picks for the person** (November 30,
    2026; owner: "should we give any hints ... remember the selection"). `categorize.match`
    returns the winning rule's or keyword's text (`matched_word`, RULES_VERSION 0.56.0), and the
    entry editor says "Sorted by the word X", "Your rule: X" or "You picked it". Sort your
    spending puts the merchant with the most rows first (`byMerchantSize`), highlights the
    category the person gave that merchant before ("picked before", `lastPick`) without choosing
    it, shows a hint under each built-in category (`categories/hints.ts`), and keeps the answer as
    a rule for every row like it. New categories: Zelle (money sent to people; renamable),
    Cash (ATM) and Interest & fees, with the words signed off the same day.
    `sort-by-merchant.test.tsx`, `test_keywords.py` "words signed off for sorting by merchant"
116. **Your cards are facts from the bank, by issuer, with a next step** (November 30, 2026;
    owner: "help them track their credit cards ... pay them down faster", "we shouldn't guess").
    Debt payoff leads with Your cards (`bills/YourCards.tsx`, `useCardPayments`): money out in
    Debt payoff, not a transfer, grouped by issuer (the first word of the tidied bank text), per
    whole month the data covers, the last 6 (invariant 51), through `cashflow.series`; last
    month's total and its share of money in (`money.ratio_bps`); Rising / Falling / Steady from
    the last 3 months against the 3 before. A card the person hasn't tracked offers Track it
    (the debt sheet with the issuer's name and its usual payment filled in, `Debt.payee`), which
    puts it in the payoff plan; a tracked one shows its balance left. Which card a payment went
    to is never inferred beyond what the bank text says. `your-cards.test.tsx`
117. **What to do next comes from the person's own debts** (November 30, 2026; owner sign-off
    of the lines and the threshold). Debt payoff's "What to do next" (`bills/DebtAdvice.tsx`,
    `debtAdvice.ts`): with two or more debts, which gets the extra first by the order the person
    chose (highest rate, else smallest balance); and each debt whose payment doesn't cover a
    month's interest, or barely does (under 1.25 × it, `BARELY_TIMES_BPS`), the month's interest
    being the payoff plan's own accrual (balance × APR ÷ 120000 through `roundDiv`). Hidden
    when there is nothing to say. `debt-advice.test.tsx`
118. **A hand-added debt's balance is asked once a month and its history kept** (November 30,
    2026; owner: "track their credit cards"). `Debt.balances` (oldest first, the device's own
    day, `dayOf`) gets each balance given: added, edited, or from Debt payoff's "Balances now?"
    (`bills/BalanceCheckIn.tsx`), shown for a debt not linked to an account whose last balance
    is from an earlier month; Same keeps the figure and still counts as given; Save with nothing
    typed says what's missing. Your cards' tracked row says "down $X since <month>" from the
    first balance to now (`progressText`). `balance-checkin.test.tsx`
119. **Money already over the person's own numbers is what's suggested for a debt, never a
    cut Qash invents** (November 30, 2026; owner: "go", with $25, over-usual counted, Home after
    shortfall). `bills/debtMove.ts` `pickDebtMove`: last whole month's most-over Budget line or
    bucket (`monthReview.mostOver`) or the category furthest over its usual (`vs_usual`), the
    bigger, at least `MOVE_MIN_CENTS` ($25), put each month on the debt first in the person's
    order (`debtAdvice.firstDebt`); `whatif.debt` says months sooner and interest saved, and it
    is said only when sooner. Debt payoff's What to do next shows it with Try it (What if,
    debts lever, the amount filled in) and Not now (`debt_move.not_now.<month>`); Home's next
    move `debt_move` comes right after shortfall (`next_move.yaml`, RULES_VERSION 0.57.0).
    `debt-move.test.tsx`, goldens `next_move.pick/debt_move_*`
120. **Qash suggests a move; the person picks each part and nothing changes until they add it**
    (December 1, 2026; owner: "give control to the user while we provide our reco. we don't
    decide for the user but suggest"). Move money to a debt (`bills/MoveSheet.tsx`, from Debt
    payoff's Try it and Plan a move): From offers the category over plan or usual first (marked
    so) then the person's biggest needs and wants last month (`useTopSpending`); How much offers
    the amount over, then $25 / $50 / $100, or their own; To offers every debt owed, the first in
    their order marked. What it buys is said on that debt alone before anything changes
    (`whatif.debt`, What if's one-loan view). Add to my plan adds the amount to the payoff plan's
    monthly extra, with Undo; "Plan $X less for <category> this month" is a separate box, shown
    only with a zero-based line this month, off until ticked. When the debt picked is not first
    in their order, it says where the plan puts extra. `debt-move.test.tsx`
121. **No shortfall is claimed while pay is unknown** (December 1, 2026; found on a real account:
    no pay set and the paycheck not confirmed, so the forecast only spent and Home called a large
    shortfall). `useForecast` sets `payUnknown` when Budget has no pay and no income series is
    confirmed, and then hands every reader a projection with no shortfall: Next 30 days asks for
    pay (`forecast/PayFirst.tsx`: the paycheck found, one tap through `payLine.setAsPay`, the one
    place Home's Found card uses too, else Set my pay), Home's card says "Pay?", Home's next
    move, safe to spend and the shortfall alert say nothing. `forecast.test.tsx` "then for pay",
    `notifications.test.tsx` "sends no shortfall alert while pay is unknown"
122. **End-of-month pay counts where the person says** (December 1, 2026; owner: "ask user if
    it's pay for the next month and let them confirm. we provide a default value of next
    month"). A paycheck (Paycheck category, money in, not a transfer) in a month's last 3 days
    is asked about once per payer in Check, on the month it landed in and the month after
    (`loadCheckRows` `monthStart`): "Pay on <date> · for which month?" with the next month
    picked. The answer is kept per payer (`settings` `pay.next_month`) and `applyPayMonths` sets
    `Entry.count_month` on that payer's end-of-month pay (on open and when Check shows); the
    cashflow rules count an entry on `count_date` (RULES_VERSION 0.58.0) and the month view
    loads by it (`countedBetween`). `pay-month.test.tsx`, golden
    `pay_counted_in_the_next_month`
123. **Home says at a glance what's at risk, in one word each** (December 1, 2026; owner: "more
    visual", "are we forewarning proactively?"). Home's At a glance (`home/GlanceCard.tsx`,
    `HOME_CARDS` `glance`): Overspending risk from `useSpendingPace` (this month's Spent against
    the plan by today: Budget's needs and wants planned, else the average spent over the last 3
    whole covered months, prorated by day; Low under the budget alert's first level, 90%, Medium
    to its second, 100%, High over, from `config/insights.yaml` `budget_alerts.levels_bps`), Till
    payday from the forecast (Pay? while pay is unknown, invariant 121) and Debt-free from the
    payoff plan; each opens its screen. `glance.test.tsx`
124. **Rainy day funds are suggested, never made for the person** (December 1, 2026; owner: "are
    we encouraging users to save for a rainy day ... we only guide and coach, finally they have
    to decide"). Home's and Goals' Rainy day funds (`goals/RainyDay.tsx`, `HOME_CARDS` `rainy`):
    Car repair, Home fix and Medical, each with a starting amount a month ($50 / $50 / $25) and a
    goal ($1,000 / $1,500 / $1,000) offered first, $25 / $50 / $100 and $500 / $1,000 / $2,000
    beside them, or the person's own; Start makes a save jar (monthly, that amount, that goal)
    within the plan's jar limit (`PlanLimit` when full); a started one reads Started; Not now
    hides the card for 30 days (`settings` `rainy_day.hidden_until`). `rainy-day.test.tsx`
125. **A month still going is compared day for day, and says when it was last pulled**
    (December 1, 2026; owner: "december has just started. today is day 1"). While the month
    shown is still going, `useMonthTotals` compares it with the same days of the month before
    (`cashflow.period_totals` from its 1st through the same day, clamped to its end;
    `previousThrough`), and Money in & out says "vs November 1–1" ; a finished month is compared
    whole. "First full month here" still follows the whole month before's data (invariant 51).
    Money in & out shows "Updated from <bank> · 5 min ago" with Refresh on a device with a
    linked account (`linking/Freshness.tsx`, `linking.last_sync_at`). `same-days.test.tsx`
126. **A code for one purpose never retires another's** (December 1, 2026; found in the pen
    test: a deletion code asked for on the public page cancelled a sign-in code in use).
    `otp_codes.purpose` (migration 0051): the newest code and the resend wait are per address
    and purpose (`otp._latest`), while a lockout is read across every purpose (`_locked_until`)
    and again under the row lock (invariant 32). A code from one purpose still never verifies
    for another (the purpose is in its hash). `test_otp_purpose.py`, `test_otp_concurrency.py`
127. **One category per name** (December 1, 2026; owner: "snacks should roll up under groceries.
    ensure any small case and mixed case is merged"). Names match with case ignored, spaces
    folded and a plural read as one ("-ies" as "-y", else a trailing "s" past three letters):
    `categories.sameName`. A new or renamed category that matches one in its kind is refused
    (`checkName`), the search box never offers to create one, and look-alikes already there
    (made before, or synced from another device) merge into the built-in one, else the first
    listed, on every open (`mergeSameNames` in `DbProvider`), moving their entries, rules, plan
    lines and goals. `category-same-name.test.ts`
128. **A tester pass is a trial the admin gives, never more** (December 1, 2026; owner: "a max
    of 20 guest/test accts ... max of 30 days free use"; 31 days and payments from day 32, same
    day). plans.yaml `tester_passes` (20 passes not removed, 31 days); under
    `STACKD_BILLING_OPEN` "admins" a pass holder may buy (`stripe_billing.open_for`). A pass starts only for the inbox it was made for (canonical, as
    trials count it), after its person ticks the server's own tester agreement
    (`consent_text.tester_terms`, kept on the row); it then runs through the one access rule
    as a trial (`entitlements._own_access`, `pass`: no card asked, the plan's bank links) and
    ends like one. Removing a pass or deleting the account ends it now, drops the email and
    frees its place. Only admins (`STACKD_ADMIN_EMAILS`) see the admin routes; anyone else
    gets 404. `test_tester_passes.py`, `tests/authz/test_billing_routes.py`
129. **Feedback is the person's own words, sent, never kept** (December 1, 2026; owner:
    "feedback in realtime"). Me → Help → Send feedback posts the text (≤ 1,000 characters) and
    the last screen outside Me (a path only, `lib/lastScreen.ts`) to `POST /api/feedback`,
    which emails the admins with the session's own account, device and plan, and stores
    nothing: no table, no audit text. 10 an hour per device. `test_feedback.py` (nothing kept,
    across every text column), `tests/authz/test_feedback_routes.py`, `send-feedback.test.tsx`
130. **A suggested budget suggests; the person decides** (December 2, 2026; owner: "are we
    ... suggesting, recommending and not just pulling data"). Budget's first screen, with no
    budget and at least one whole month (invariant 51), is a plan from the person's own months
    through `budget.suggest` (both engines, goldens), with the pay it used and the unsorted
    spending it left out said on screen. Every trim starts unticked; nothing is saved until
    "Use this budget", which writes an ordinary zero-based budget; "Set up my own" always
    remains. `budget.suggest` goldens, `suggested-budget.test.tsx`
131. **Home leads with one thing to do** (December 2, 2026; owner: "are we ... proactive").
    The next move is drawn right under This month (since December 14, 2026 above Home's parent
    buttons, never inside a parent) whatever the saved order (a shortfall still
    leads even when hidden; otherwise hiding it hides it), and no reminder (backup) sits above
    it. Rows to confirm on Check come right after a shortfall in `config/next_move.yaml`,
    counted live by `loadCheckRows` so answering them moves Home on. Goldens
    `next_move.pick/check_month_*`, `shortfall_beats_check_month`, `home-next-first.test.tsx`
132. **Sorting is asked for when it throws the numbers off** (December 2, 2026). One reading,
    `review/unsorted.ts` `unsortedOf` (rows that need sorting; the uncategorized share of
    money out by `money.ratio_bps`), feeds Home's next move (`sort_spending`, after rows to
    check) and Money in & out's first card; both stay quiet under `unsorted_share_bps` in
    `config/next_move.yaml`. Goldens `next_move.pick/sort_spending_*`,
    `check_month_before_sort_spending`, `sort-nudge.test.tsx`
133. **An Insights card says what to try only when there's something worth trying**
    (December 2, 2026). `InsightCard` `next` draws one link under the card (never inside it,
    which is itself a link): Money in & out, when running over, the suggested budget's biggest
    trim opening What if → Spend less filled in; Budget & jars with no budget, the suggested
    budget; Bills & subscriptions, the next subscription question. No new number: each comes
    from `budget.suggest` or the subscription check. `insight-try.test.tsx`
134. **Reading a bank needs the person's permission, for a year** (December 6, 2026; owner;
    Section 1033 as written in 2024, enjoined and being rewritten). Before Plaid is asked for
    anything, the person reads who reads, from where, what, why, for how long and how to stop,
    and ticks a box; the server builds the same words (`linking/authorization.py`) and refuses
    others (409 `consent_mismatch` / `consent_outdated`), then keeps them in `link_consents`
    (shown under What you agreed to, in the export). Each bank is read for
    `linking.authorization_days` (365) from its link or renewal; past it every read route
    answers 403 `renew_required` before any call to Plaid, Disconnect stays open, and one email
    asks `renew_notice_days` (30) before the end, once a term. `test_linking_authorization.py`,
    `linking.test.tsx`
135. **What a bank sends is data, never trusted** (December 6, 2026; found by
    `tests/security/test_linking_hostile_plaid.py`: a Plaid answer whose list held something
    other than an object crashed loans, investments and card details with a 500). Every reader
    in `app/linking/plaid.py` goes through `_obj` / `_objs` (objects only), `_cents` (numbers
    only, within 2^53 − 1), `_bps` (0 to 400%, else unknown) and `_day` (a real calendar date,
    else unknown); an answer that isn't an object is 502 `provider_error`. A rate or date the
    bank didn't send properly is asked of the person, never guessed. Transactions, balances,
    the shared accounts and Link's results read the same way.
136. **A pay stub gives numbers and line names, nothing about the person** (December 7, 2026;
    found by `paystub-reader.test.ts`: "Employee 123-45-6789 1,000.00" under Deductions kept
    "Employee 123-45-" as a line name). `importers/paystub.ts` keeps only the pay date, gross,
    net and each line's name and amounts; a line with a Social Security number's shape anywhere,
    or 5 or more digits before its amount, or naming an account, number, id, rate or hours, is
    skipped whole; the file is never kept or sent, and nothing of a stub is in any request.
    `paystub-reader.test.ts` · `e2e/paycheck.spec.ts`
137. **Both engines agree at the limits, sums included** (December 7, 2026; found by the
    paycheck goldens at 2^53: the TS port added amounts as floats, so two paychecks near the
    limit were too_large on the device and fine in Python). Any sum or product of cents in the
    port that Python computes exactly is BigInt (`roundDiv` of a BigInt, `mul`), and a figure
    past 2^53 − 1 is too_large in both through the output check.
    `paycheck.summary/the_two_largest_paychecks_average_exactly` ·
    `paycheck.stub/lines_past_the_limit_are_more_than_earned` ·
    `paycheck.compare/repeated_lines_past_the_limit_are_too_large`
138. **A row this version can't read is left out, never a stopped screen** (December 7, 2026;
    found by destructive testing: one bill with a cadence the engine refused (`invalid_interval`)
    made the forecast, Subscriptions and Insights throw for every bill). Rows travel between
    devices on different versions (backup, household), so the forecast, the subscription costs and
    checks and lumpy bills read only cadences this version knows (`intervals.readableInterval`);
    Bills still lists the row so the person can fix or remove it.
    `monarch-hardening.test.tsx` "a bill with a cadence this app doesn't know"; store orders
    (December 8, 2026: found by destructive testing, one order total past 2^53 − 1 emptied every
    card): each of the four order rules fails alone (`useOrderInsights` `safely`).
    `orders-value.test.tsx` "orders whose totals together pass what the engine holds"
139. **What names a category follows it when it is removed** (December 7, 2026; found by
    destructive testing: removing a category left split rules and saved views pointing at it).
    `removeCategory` moves entries, merchant rules, plan lines, spend-less goals, split rules
    (two percent parts landing in one category become one, still 100%) and saved views, in one
    transaction. A new setting that stores category ids joins it. Known gaps, harmless (an id
    that no longer exists never matches): `bills.regular_categories`, `fixed.override`.
    `monarch-hardening.test.tsx` "removing a category moves it in split rules and saved views"
140. **A rule acts on the row the bank settles** (December 7, 2026; found by destructive
    testing: a card charge arrives pending, then posts as a new row that replaces it, and the
    split rule never split it). Split rules skip pending rows and apply to every new row of an
    import or a sync, a posted row that replaced a pending one included; a row with parts is
    never split again. Every band of `recurring.detect` holds three charges at least (found by
    the engines' parity fuzz: two charges a price band split apart read as a quarterly bill;
    RULES_VERSION 0.70.0).
    `monarch-hardening.test.tsx` "a card charge that arrives pending, then posts" ·
    `recurring.detect/a_band_needs_three_charges`
141. **A live read is used only for the key it was read for** (December 8, 2026; found by
    destructive testing: Dexie keeps a query's previous answer for one render after its key
    changes, so Budget's Ring flashed "Over, Planned $0.00" with the last budget's (empty) lines,
    and Past and ahead drew the month flat from the empty pre-switch rows and ran twice). A
    `useLiveQuery` whose answer depends on another value returns that value with it
    (`useBudget` lines tagged with the budget id, `usePastBalances` rows with the account and
    switch) and the answer counts only when it matches. `qa-budget-forecast-dec8.test.tsx`
    "never flashes Over", "never draws the month flat". Same round: both sides of a flow add up
    when a refund beats its category (a Refunds source), an engine limit (`too_large`) on Home
    says so instead of "Adding up" forever, and an order with an impossible date is refused at
    the door and passed over by every reader (`qa-home-dec8`, `qa-tx-orders-dec8`).
142. **A card keeps its place in one list, so it is never made anew** (December 9, 2026; found by
    CI failing on the Covered card twice: Home drew its first three cards and the rest as two
    lists around the backup tip, so a card that came into view above moved another across the
    boundary and React built it from scratch: it blinked and forgot its own choices, like Days).
    A screen draws its cards as one keyed list; anything placed between them is an item of that
    list. `home-covered.test.tsx` "a card that appears above it never draws it anew".
64. **A balance says where it came from** (October 29, 2026). One helper
    (`linking/anchorText.ts`) names a balance's source everywhere: a statement's date, the bank
    and when it last synced ("from First Platypus Bank · synced 5 min ago"), or "you entered".
    A linked account is never "you entered", "Manual balance" or "Never imported". Found on
    Accounts & imports and Next 30 days' "How we calculated this".
    `settings-data.test.tsx` invariant 64 · `forecast.test.tsx` invariant 64
65. **A linked card is a debt in the plan, counted once** (October 29, 2026). The payoff plan
    and everything built on it (Home's Debt-free card, What if, the month review, the balance
    comparison) read one list, `debtPlan.readPlanDebts`: hand-added debts plus each linked
    card at the bank's balance with the issuer's APR and minimum, or the person's own when the
    issuer sent none (asked once). A hand-added debt the person paired with a linked card is
    that card (one row, the bank's balance), and net worth leaves it out beside the account.
    Found when Debt payoff showed linked cards on top and "No cards or loans yet" below.
    A card's rate typed by hand is 0% to 40%; any other debt's 0% to 400%, asked once above 40% (`bills/apr.ts`). `debt-linked-cards.test.tsx`
66. **A count says only what changed, or what is still to do** (October 29, 2026). A linked
    sync counts a row as updated only when it differs from what is stored (a row sent again
    as it is is not written at all), a pending row posting is one update, and split parts and
    partners moved with a row are not counted (`sync.sameRow`); "Up to date." when nothing
    changed, else "3 new · 1 updated". Home's "Found in your statements" counts the paycheck
    only while it is still offered (Budget has no pay yet). Found as "Up to date: 170 updated"
    with nothing changed, and "1 paycheck" after pay was set.
    `linked-sync.test.tsx` invariant 66 · `home-visual.test.tsx` "once Budget has pay…"
73. **An ended plan is named for what ended, the same on the screen and in the email**
    (October 30, 2026). One rule, `services/plan_end.end_reason`, reads why a lapsed account's
    plan ended (a trial, a paid plan, Founding, the household's plan no longer covering them,
    the holder's plan ending over its payment, or a payment returned); the ended email and
    `GET /api/billing` `ended` both use it, and the Plan screen's notice
    (`billing/planEnd.endNotice`) takes the email's own words. A paid plan or a household's
    cover is never "your trial", and an inbox that can't buy again is never told to pick a
    plan. Found in the journey map: every end read "Your trial has wrapped up".
    `test_plan_end.py` · `test_household_matrix.py` (each end's email against `ended`) ·
    `trials.test.tsx` invariant 73
74. **Getting back in never outruns the owner** (October 30, 2026). A request to get back in
    without a passkey (`services/recovery.py`) comes only from a locked email-code session of an
    account that has passkeys, is one at a time (a unique index; every step takes the account's
    lock), and is ready after 24 hours or when the household partner on the same live plan,
    the very person chosen, types the code read to them (then for that session only; asking
    again clears the approval). Every passkey check on the account while it waits ends every
    waiting request (each takes the account's lock, `account_lock.lock_account`, before any
    other write, so it never deadlocks with a recovery finishing), and so does Cancel on a
    signed-in device; only the locked session that started it may also cancel, decided under
    the lock, and a cancel that finds nothing waiting says nothing. Only a session that never used a passkey and wasn't opened by a phone may finish
    it, so an ordinary "add a passkey" never removes the others, and a passkey made while the
    owner cancels is rolled back (409 `recovery_closed`), and one tried after the owner cancelled
    is answered the same (`recovery.closed_for`), whichever order they come in. Finishing removes every old passkey
    and ends every other session; unless the partner-approved session finishes, export, email
    change, bank linking, backup changes and the partner choice wait a day (one message,
    `RECOVERY_HOLD_MESSAGE`). Found in the journey map: an account whose passkeys were all lost
    had no way back; the review found two requests at once, an approval moving sessions and a
    cancel racing a new passkey.
    `test_recovery.py` · `authz/test_recovery_routes.py` · `recovery.test.tsx`
75. **Only a card from a US bank starts a plan** (October 30, 2026; owner decision October 17,
    2026). Prices in dollars don't keep other cards out, and Radar Lite has no custom rules, so
    before any web plan starts the webhook reads the payer's country from the payment method
    (`stripe_billing.payer_country`: a one-time payment's, else the subscription's default,
    which a trial that charges nothing still has; a US bank account is US). A known country
    other than the US refuses the purchase through the same path as a second plan
    (`_refuse_purchase`, `first_payment` `foreign_card`), whichever event comes first (a
    subscription first announced `incomplete` is checked, with the second-plan and deletion
    checks, when it turns live): the
    subscription ends at once, anything taken comes back in full under its own tag, once, a
    Founding place is never taken, the person is emailed once and the Plan screen asks for a
    US card (`BillingOut.foreign_card_refused`). Link's method names no country, so its charge's
    is read (the card or bank behind it); a country no one names (a trial through Link, nothing
    charged yet) lets it through and
    is logged; a Stripe outage keeps nothing so Stripe sends the event again. Every request
    names `STRIPE_VERSION`, the live endpoint's version. Found in the go-live review: the
    Radar rule the spec named needs a paid Radar plan.
    `test_us_cards.py` · `billing.test.tsx` · `e2e-payments/checkout.spec.ts`

91. **Search never strands anyone, and keeps nothing typed** (November 16, 2026; owner decision
    the same day). Every screen in the app is in search (`features/search/searchIndex.ts`) or
    named in `NOT_SEARCHABLE` with its reason, and every result opens a real screen with the row
    it names on it; a screen added without either fails the test. Results follow the same access
    table the app uses (`AccessGate.accessRoutes` / `mayOpen`): a split-bill guest sees Splits and
    Me only, a lapsed plan the plans, export and deletion only; a feature the plan doesn't
    include says "Not on your plan" and opens the plans, never a locked screen; installing is
    offered only in a browser tab. Matching is the same every time (fixed order, no language
    rules, typos forgiven only from four letters). Search runs on this device only: nothing
    typed is sent or stored; Recent keeps the ids of places opened, per account, and goes on
    sign-out and deletion. The sheet's footer says so, and that this is why we can't tell what
    is hard to find. The person's own data (merchants, entries, amounts, jars, bills, tags,
    accounts; `dataSearch.ts`) is read from this device's database only, follows the same
    access table, is never kept in Recent, and the full list behind See all takes what was
    searched in navigation state, never the address (a reload sends only the address).
    `search.test.tsx` · `search-data.test.tsx` · `a11y.test.tsx` · `e2e/search.spec.ts`

92. **A document's total is the person's to confirm, and only it is kept** (November 16, 2026;
    owner decision the same day). An investment or loan document becomes one Net worth item
    only after the person sees the name, amount, date and kind and taps Add or Update; until
    then nothing is written. What is kept is those four and that it came from a document,
    never the file, an account number or a holding, and nothing of it is sent. A document with
    a total is never imported as transactions, so an investment's activity never counts as
    spending; a bank or card statement never reads as a total.
    `document-totals.test.ts` · `import-flow.test.tsx` · `e2e/net-worth-documents.spec.ts`

59 (again, October 29, 2026). The sweep was repeated on main after #51: every
`db.transaction(...)` body in `apps/web/src` (47) was read for awaits of anything but Dexie,
including the linking sync write, the import commit, the backup merge, the household pull and
split, goals, milestones, receipts, categories, budgets and settings writes, and no
`useLiveQuery` callback writes. None was found. `transaction-scope.test.ts` now fails on any
transaction body that awaits something other than the database or a helper read and listed as
Dexie-only, and runs a linked sync page with the engine answering a task later.

## Working to these rules

- **Before fixing**, name the rule the defect broke, and write the failing test first (a
  two-connection test for a lock, a real flow for a cross-feature bug).
- **Sibling check:** find every other path that reads or writes the same data or takes the same
  lock, and fix or confirm each. Where two paths must agree, give them one helper. The commit
  message lists what was checked.
- **Then** run the test against the old code and see it fail, and add a rule here when a new
  kind of defect appears.
- A new money path (a new import kind, a new sync step, a new screen total) joins
  `money-month.test.tsx`.
- Where unit tests fake a browser API (passkeys, storage, the camera), a Playwright journey
  walks the real one (invariant 84).
143. **Money in on a card is never income or saving** (December 15, 2026; owner: "any money sent
    to a card is paying off debt, not income or saving; we can always confirm with the user").
    Found on a real account: a card payment whose words the transfer list didn't know counted as
    money in. `transferRules.settleCardIn` settles every money-in row on a credit card once
    (`Entry.card_in`): a payment (a transfer) when its words say so; a refund when it is already
    in a spending category, or when the card paid that store in the last 180 days (it takes the store's category, so it nets against what was
    bought); otherwise a payment that Check asks about ("Money in on your card": Paid my card /
    A refund, which puts it in Other). It runs after every import and linked sync and when the
    app opens; a row the person ticked or sorted, and their later change, stand. Checking-side
    payments to a card stay transfers (invariant 105). `card-in.test.tsx`.
144. **An effect never depends on an object made fresh on every render** (December 15, 2026;
    found when Where it went froze Chrome). Watch out keyed its unsorted-share effect on
    `home.month`, which `useMonthTotals` returns as a new object each render; the effect set
    state each time, so it ran about 5,000 times a second on Your money and hung the heavier
    Where it went. Effects depend on the stable values inside (`entries`, `totals`); siblings
    checked (every effect keyed on a month, forecast or view object). `watch-out-loop.test.tsx`
    fails on the old code.
145. **Money counts in the period the person put it, through every reader and every sync**
    (December 15, 2026; found by the brief's audit, M5 and M6). A Nov 28 paycheck moved to Dec 1
    (`Entry.count_on` / `count_month`) went back to November when the bank posted it with a new
    id, because `sync.carryEdits` didn't carry the moved day; and range bars, the weekly recap,
    Fixed vs flexible and the household summary fetched entries by their real date, so the
    moved pay showed in neither month. `carryEdits` now carries every call the person made on a
    pending row (count_on, count_month, refund_wait, paid_back, split_bill, split_settle, a
    settled card_in), and every reader that feeds a cashflow rule over a span uses
    `countedBetween`. Siblings checked: every `entriesBetween` caller (the rest read spending,
    look for the pay itself, or feed rules that use the real date). `linked-sync.test.tsx` (M6)
    and `moved-pay.test.ts` fail on the old code.
146. **A card payment counts once, before and after the card is linked** (December 15, 2026;
    the brief's audit, M8). A payment from checking to a card Qash didn't hold counts as Debt
    payoff, since the card's purchases aren't here. Once the card is held and its purchases
    arrive, a payment dated on or after the card's first row would count the same money twice.
    `transferRules.settleCardPayoffs` turns those into transfers after every sync, import and
    app open; payments before the card's first row stay Debt payoff (spending Qash never saw),
    and a row the person ticked, and their undo, stand (`transfer.card_payoffs_done`).
    `card-payoff-linked.test.ts`.
147. **Every parent equals the sum of its children, to the cent, checked on every refresh**
    (December 15, 2026; the owner's one calculation, G.27). Home's four, Where it went's charts
    and tables and the money flows each grouped money their own way: refunds dropped, moves into
    savings and jar deposits mixed into Savings, Debt payoff called Saved, Left over different on
    a phone and a computer, shares of a calendar month's take-home that went grey with moved pay.
    Now one view (`four/periodView.ts` `buildPeriodView`) feeds them all: period → money in
    (income + to sort) → four parts + Not sorted → categories → entries, and `reconcile(view)`
    names any parent that isn't the sum of its children (In = Out + Left, Out = Σ parts, each part
    = Σ categories, each category = Σ entries, a month = Σ its pay periods). `usePeriodView` runs
    it on every refresh and stores it in `computed_results` `reconcile:<today>`. Siblings checked:
    `useFourParts`, `slices.ts`, `levels.ts`, `flow.ts`, `useFlow`, Where it went, Budget (its own
    plan reading, same totals). `one-calculation.test.tsx`, `home-four.test.tsx`. Since G.29 the
    view is the rule `four.view` (with `four.reconcile`): `stackd_rules/four.py` is the source of
    truth, ported to `packages/rules/src/four.ts`, with golden cases in
    `services/rules/tests/golden/four.*` (moved pay, a card and its payment once, refunds, moves
    and jars apart, every tone and one-decimal edge, no income, a broken view named); the parts,
    shares, colours and the check are computed there and nowhere in the app, which calls it once
    per view through `bridge.fourView`.
148. **A card's old debt counts once, as Paying off cards, only above new spending, until $0**
    (owner, December 15, 2026: "card old debt as Needs until $0"; the split picked by the owner
    the same day). Once a card is held, its purchases count on the card and payments into it are
    transfers (146), so what it owed before its first row was never counted anywhere and Fixed
    read too low. `transferRules.settleOldCardDebt` runs `credit.old_debt` over each card's latest
    bank balance and posted rows after every sync, import and app open and keeps each payment's
    share on the card's row (`Entry.old_debt_cents`); `ruleEntries.countedAs` hands that share to
    every rule as money out in Paying off cards (`cat-card-payoff`, a need, hidden from pickers),
    so the one calculation (147) and every total read it the same way. A payment that only covers
    new spending counts nothing, the old debt never grows back once paid, and a row the person
    changes is worked out again. `old-card-debt.test.ts`, golden cases in
    `services/rules/tests/golden/credit.old_debt/`.
