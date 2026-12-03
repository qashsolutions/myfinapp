"""Transactional email.

The provider is still an open choice (docs/spec.md "Architecture & stack": transactional
provider). Every candidate offers an SMTP relay, so SMTP keeps the decision open without
adding a host to the outbound allowlist. `console` prints in development; `memory` records
for tests.
"""

from __future__ import annotations

import html
import logging
import re
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage
from functools import lru_cache
from importlib.resources import files
from typing import Protocol

from app.config import get_settings
from app.services.names import for_email

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Message:
    """One email. `text` is the whole message as plain text, always sent. Every message also
    goes out as HTML in the Qash layout (owner, November 24, 2026: the logo, the same words);
    `rows` (label, value) draw as a table and `actions` (label, link) as buttons there, and
    `html_text`, when given, is the prose the HTML shows instead of `text` (so the rows and
    links aren't said twice)."""

    to: str
    subject: str
    text: str
    rows: tuple[tuple[str, str], ...] = ()
    actions: tuple[tuple[str, str], ...] = ()
    html_text: str | None = None
    # Small grey print under a line, after the buttons (where a change was done).
    fine_print: str | None = None

    @property
    def html(self) -> str:
        return render_html(self)


BRAND = "#4339FF"  # the logo's blue (apps/web/public/icons/logo.png)
INK = "#1B1B2F"
SUB = "#5B5B70"
LINE = "#E6E6EF"
# The logo travels inside each email as an inline image (cid), so no mail app has to fetch
# it: Gmail's image proxy showed it broken when it was a link (November 24, 2026).
LOGO_CID = "qash-logo"


@lru_cache
def logo_png() -> bytes:
    return files("app").joinpath("static/email-logo.png").read_bytes()


_URL = re.compile(r"https?://[^\s<>\"]+")


_LINK = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")


def plain(text: str) -> str:
    """The plain-text reading of `[words](link)`: the words alone."""
    return _LINK.sub(lambda m: m.group(1), text)


def with_urls(text: str) -> str:
    """The plain-text email's reading of `[words](link)`: the words, then the link."""
    return _LINK.sub(lambda m: f"{m.group(1)} ({m.group(2)})", text)


def _paragraph(text: str) -> str:
    """Escaped, links clickable, single line breaks kept; `[words](link)` links the words."""
    parts: list[str] = []
    at = 0
    for m in _LINK.finditer(text):
        parts.append(_autolink(text[at : m.start()]))
        url = html.escape(m.group(2), quote=True)
        parts.append(
            f'<a href="{url}" style="color:{BRAND};font-weight:600">{html.escape(m.group(1))}</a>'
        )
        at = m.end()
    parts.append(_autolink(text[at:]))
    return "".join(parts).replace("\n", "<br>")


def _autolink(text: str) -> str:
    out = html.escape(text)
    return _URL.sub(lambda m: f'<a href="{m.group(0)}" style="color:{BRAND}">{m.group(0)}</a>', out)


def app_link() -> str:
    """The app's Home, where the logo in every email goes."""
    return f"{get_settings().origins[0].rstrip('/')}/"


def security_link() -> str:
    """Sign-in & security, where a device you don't recognise is signed out."""
    return f"{get_settings().origins[0].rstrip('/')}/me/security"


# What Qash is, under the logo in every email (owner, December 2, 2026).
TAGLINE = (
    "Personal budgeting and fiscal prudence for everyone. Privacy first, zero AI, no ads ever."
)


def render_html(message: Message) -> str:
    """The Qash layout every email shares: the logo carried inside the email (cid, nothing
    fetched), the subject as the heading, the words, any table and buttons, a short footer.
    Inline styles and tables only, as mail apps need."""
    paragraphs = [p.strip() for p in (message.html_text or message.text).split("\n\n")]
    body = "".join(
        f'<p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:{INK}">{_paragraph(p)}</p>'
        for p in paragraphs
        if p
    )
    table = ""
    if message.rows:
        cells = "".join(
            f'<tr><td style="padding:10px 12px;border-top:1px solid {LINE};color:{SUB};'
            f'font-size:14px;white-space:nowrap;vertical-align:top">{html.escape(k)}</td>'
            f'<td style="padding:10px 12px;border-top:1px solid {LINE};color:{INK};'
            f'font-size:15px;font-weight:600">{html.escape(v)}</td></tr>'
            for k, v in message.rows
        )
        table = (
            f'<table role="presentation" cellpadding="0" cellspacing="0" width="100%" '
            f'style="border-collapse:collapse;border:1px solid {LINE};border-radius:12px;'
            f'margin:0 0 20px">{cells}</table>'
        )
    buttons = "".join(
        f'<p style="margin:0 0 12px"><a href="{html.escape(url, quote=True)}" '
        f'style="display:inline-block;padding:12px 22px;border-radius:999px;'
        f"background:{BRAND if i == 0 else '#FFFFFF'};color:{'#FFFFFF' if i == 0 else BRAND};"
        f'border:2px solid {BRAND};font-weight:700;font-size:15px;text-decoration:none">'
        f"{html.escape(label)}</a></p>"
        for i, (label, url) in enumerate(message.actions)
    )
    fine = (
        f'<p style="margin:20px 0 0;padding-top:14px;border-top:1px solid {LINE};'
        f'font-size:13px;line-height:1.5;color:{SUB}">{_paragraph(message.fine_print)}</p>'
        if message.fine_print
        else ""
    )
    # The table sits after the first paragraph, which says what happened.
    first, _, rest = body.partition("</p>")
    content = f"{first}</p>{table}{rest}" if first else table + body
    return (
        '<!doctype html><html><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f"<title>{html.escape(message.subject)}</title></head>"
        f'<body style="margin:0;padding:0;background:#F4F4F8">'
        f'<table role="presentation" cellpadding="0" cellspacing="0" width="100%" '
        f'style="background:#F4F4F8"><tr><td align="center" style="padding:24px 12px">'
        f'<table role="presentation" cellpadding="0" cellspacing="0" width="100%" '
        f'style="max-width:560px;background:#FFFFFF;border-radius:16px">'
        f'<tr><td style="padding:28px 28px 8px">'
        f'<a href="{html.escape(app_link(), quote=True)}" style="display:inline-block">'
        f'<img src="cid:{LOGO_CID}" width="104" height="31" alt="Qash" '
        f'style="display:block;border:0"></a>'
        f"<p style=\"margin:8px 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',"
        f'Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.4;color:{SUB}">'
        f"{html.escape(TAGLINE)}</p></td></tr>"
        f'<tr><td style="padding:12px 28px 12px;font-family:-apple-system,BlinkMacSystemFont,'
        f"'Segoe UI',Roboto,Helvetica,Arial,sans-serif\">"
        f'<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:{INK}">'
        f"{html.escape(message.subject)}</h1>{content}{buttons}{fine}</td></tr>"
        f'<tr><td style="padding:16px 28px 28px;border-top:1px solid {LINE};'
        f"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,"
        f'sans-serif;font-size:13px;color:{SUB}">Qash Solutions Inc. · '
        f'<a href="mailto:support@qash.solutions" style="color:{SUB}">'
        f"support@qash.solutions</a></td></tr>"
        "</table></td></tr></table></body></html>"
    )


class EmailSender(Protocol):
    def send(self, message: Message) -> None: ...


class ConsoleEmailSender:
    def send(self, message: Message) -> None:
        log.info("email to %s | %s\n%s", message.to, message.subject, message.text)
        print(f"--- email to {message.to}\nSubject: {message.subject}\n\n{message.text}\n---")


class MemoryEmailSender:
    def __init__(self) -> None:
        self.outbox: list[Message] = []

    def send(self, message: Message) -> None:
        self.outbox.append(message)


class SmtpEmailSender:
    def send(self, message: Message) -> None:
        s = get_settings()
        msg = EmailMessage()
        msg["From"] = s.email_from
        msg["To"] = message.to
        msg["Subject"] = message.subject
        msg.set_content(message.text)
        msg.add_alternative(message.html, subtype="html")
        msg.get_payload()[1].add_related(
            logo_png(), maintype="image", subtype="png", cid=f"<{LOGO_CID}>"
        )
        with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=10) as smtp:
            if s.smtp_starttls:
                smtp.starttls()
            if s.smtp_user and s.smtp_password:
                smtp.login(s.smtp_user, s.smtp_password.get_secret_value())
            smtp.send_message(msg)


@lru_cache
def get_sender() -> EmailSender:
    backend = get_settings().email_backend
    if backend == "smtp":
        return SmtpEmailSender()
    if backend == "memory":
        return MemoryEmailSender()
    return ConsoleEmailSender()


def deletion_code_message(to: str, code: str, ttl_minutes: int, link: str) -> Message:
    """The public deletion page's code (docs/spec.md 1W "W.3"); the link carries the same code."""
    return Message(
        to=to,
        subject=f"Confirm deleting your Qash account: {code}",
        text=(
            f"Someone asked to delete the Qash account for this address. To confirm, enter "
            f"this code on the deletion page: {code}\n\nOr open: {link}\n\n"
            f"It expires in {ttl_minutes} minutes and works once. If this wasn't you, ignore "
            "this email; nothing happens without the code.\n"
        ),
    )


def split_invite_message(
    to: str, name: str, masked: str, link: str, reminder: bool = False
) -> Message:
    """A split-bill invite (November 8, 2026): who asks, never a group's name or an amount. The
    link works only after signing in with the code sent to this inbox. A reminder (November 11,
    2026) is the same message with a new link."""
    # The name is the organizer's own text going to a stranger: never a link (round 7), and one
    # stored before the name rule reads as a stand-in.
    name = for_email(name)
    return Message(
        to=to,
        subject=f"{'Reminder: ' if reminder else ''}{name} invited you to split bills on Qash",
        text=(
            f"{name} ({masked}) invited you to split bills on Qash. It's free for you: no plan, "
            f"no card, no bank.\n\nOpen the invite: {link}\n\n"
            "Only this email address can join, and the invite stops working in 7 days. If you "
            "don't know them, open it and choose \"I don't know them\"; they can't invite you "
            "again. Qash never asks you to send money.\n"
        ),
    )


def otp_message(to: str, code: str, ttl_minutes: int) -> Message:
    return Message(
        to=to,
        subject=f"Your Qash code: {code}",
        text=(
            f"Enter this code in Qash: {code}\n\n"
            f"It expires in {ttl_minutes} minutes and works once. "
            "If you didn't ask for it, you can ignore this email; nobody can sign in "
            "without the code and your passkey.\n"
        ),
    )


def weekly_recap_message(to: str, link: str) -> Message:
    """The weekly recap by email (fast-follow 6). No numbers: those stay on the device."""
    return Message(
        to=to,
        subject="Your weekly recap is ready",
        text=(
            "Your week in Qash is ready to look at: what came in, what went out, what you "
            f"kept, and where your jars stand.\n\nOpen your recap: {link}\n\n"
            "This email never carries your numbers; they stay on your device. To change the "
            "day, the time, or how this arrives, open Me \u2192 Notifications in the app.\n"
        ),
    )


# A household of two is one plan (owner decision, October 29, 2026; invariant 54): every note
# about that plan ending says so, to both of them.
SHARED_NOTE = (
    "This is the plan you share in your household: one price covers both of you, so it ends "
    "for both of you on the same day. Either of you can pick a plan that covers you both.\n\n"
)


def plan_ending_message(
    to: str,
    end: str,
    link: str,
    trial: bool,
    *,
    shared: bool = False,
    banks: bool = False,
    tester: bool = False,
) -> Message:
    """The day before a free trial or a cancelled plan ends (owner decision, October 14, 2026;
    friendly, not a warning: October 20, 2026). `banks`: a trial with nothing ever paid that
    holds a linked bank, which goes when it ends (invariant 99). `tester`: the trial is a tester
    pass, so the note thanks them and asks for feedback (owner sign-off, December 2, 2026)."""
    what = "Your free trial" if trial else "Your Qash plan"
    if shared:
        what = "Your shared free trial" if trial else "Your shared Qash plan"
    if tester:
        what = "Your Qash tester pass"
    return Message(
        to=to,
        subject=f"{what} wraps up on {end}",
        text=(
            f"Hi! {what} wraps up on {end}.\n\n"
            + ("Thank you for testing Qash.\n\n" if tester else "")
            + (SHARED_NOTE if shared else "")
            + f"Want to keep going? Pick a plan here:\n{link}\n\n"
            "No pressure. If you don't, you'll have 7 more days to choose a plan or download "
            "your data, and what's on your device stays there until you decide.\n"
            + (
                "\nIf you don't pick a plan, your linked bank is disconnected when it ends. The "
                "accounts and entries on your device stay, and linking it again takes a minute.\n"
                if banks
                else ""
            )
            + (
                "\nAnything you'd change? Open Me, then Help & legal, then Send feedback. It "
                "comes straight to us.\n"
                if tester
                else ""
            )
        ),
    )


def plan_ended_guest_message(to: str, link: str, *, trial: bool = True) -> Message:
    """The trial or plan ended while the person is in a split group (owner decision, November 8,
    2026): they stay on as a guest, free, and nothing is deleted for it."""
    what = "trial" if trial else "plan"
    return Message(
        to=to,
        subject=f"Your Qash {what} has ended. Your split groups stay",
        text=(
            f"Hi! Your Qash {what} has ended.\n\n"
            "You're in a split group, so you keep Splits as a guest, free: add bills, see who "
            "owes what and settle up. Budgets, goals and the rest of Qash are paused, and what's "
            "on your device stays there.\n\n"
            f"Want everything back? Pick a plan here:\n{link}\n\n"
            "If you leave all your groups, you'll have 7 days to choose a plan or download your "
            "data before the account closes.\n"
        ),
    )


def plan_ended_message(
    to: str,
    delete_on: str,
    link: str,
    *,
    trial: bool = True,
    shared: bool = False,
    banks_disconnected: bool = False,
) -> Message:
    """The trial or paid period has ended with no subscription: the first of the daily notes.
    A paid plan's note never says "trial" (October 28, 2026)."""
    what = "trial" if trial else "plan"
    return Message(
        to=to,
        subject=f"Your shared Qash {what} has wrapped up"
        if shared
        else f"Your Qash {what} has wrapped up",
        text=(
            f"Thanks for {'trying' if trial else 'using'} Qash. Your {what} has wrapped up, and "
            "nothing has been deleted.\n\n"
            + (SHARED_NOTE if shared else "")
            + f"Keep going: {link}\n\n"
            "Or take your data with you: open the app, then Me → Download all my data.\n\n"
            f"Your account stays open until {delete_on}. After that we close it, and what's on "
            "your device stays there until you choose to download it or erase it.\n"
            + (
                "\nYour linked bank was disconnected, as a trial's bank link ends with it. The "
                "accounts and entries on your device stay.\n"
                if banks_disconnected
                else ""
            )
        ),
    )


def _dollars(cents: int) -> str:
    return f"${cents // 100}" if cents % 100 == 0 else f"${cents // 100}.{cents % 100:02d}"


def founding_choice() -> str:
    """The plans to keep going with, priced from plans.yaml (never a number of our own)."""
    from app.rules_server.entitlements import load_plans  # noqa: PLC0415 - avoids a cycle

    plans = load_plans()["plans"]
    parts = []
    for key in ("private", "connected"):
        p = plans[key]
        monthly, yearly = p["price_cents"]["monthly"], p["price_cents"]["yearly"]
        parts.append(f"{p['label']} ({_dollars(monthly)} a month or {_dollars(yearly)} a year)")
    return " or ".join(parts)


def founding_ending_message(
    to: str, end: str, link: str, *, tomorrow: bool, shared: bool = False
) -> Message:
    """30, 7 and 1 day before a Founding membership's 4 years end (owner decision, October 28,
    2026): a thank-you and the plans to keep going with; nothing is charged unless they choose.
    `shared`: the membership covers a household of two, and both get this (invariant 54)."""
    when = f"tomorrow, {end}" if tomorrow else f"on {end}"
    years = _founding_years()
    whose = "Your household's" if shared else "Your"
    return Message(
        to=to,
        subject=f"{whose} Founding membership ends tomorrow"
        if tomorrow
        else f"{whose} Founding membership ends on {end}",
        text=(
            f"{whose} {years} years of Founding end {when}. Thank you for being one of the "
            "first.\n\n"
            + (SHARED_NOTE if shared else "")
            + f"To keep going, pick {founding_choice()}. Nothing is charged unless you choose.\n\n"
            f"Pick a plan: {link}\n"
        ),
    )


def founding_ended_message(to: str, delete_on: str, link: str, *, shared: bool = False) -> Message:
    """The day a Founding membership's term ends (owner decision, October 28, 2026)."""
    years = _founding_years()
    whose = "Your household's" if shared else "Your"
    return Message(
        to=to,
        subject=f"{whose} Founding membership has ended",
        text=(
            f"{whose} {years} years of Founding have ended. Thank you for being with Qash from "
            "the start.\n\n"
            + (SHARED_NOTE if shared else "")
            + f"You have 7 days, until {delete_on}, to pick a plan or download your data. To keep "
            f"going, pick {founding_choice()}; nothing is charged unless you choose.\n\n"
            f"Pick a plan: {link}\n\n"
            "Or take your data with you: open the app, then Me → Download all my data. What's on "
            "your device stays there until you decide.\n"
        ),
    )


def _founding_years() -> int:
    from app.rules_server.entitlements import load_plans  # noqa: PLC0415 - avoids a cycle

    return int(load_plans()["founding"]["term_years"])


def plan_lapsed_reminder_message(
    to: str, delete_on: str, days_left: int, link: str, *, shared: bool = False
) -> Message:
    """One a day for the rest of the 7 days after a plan ended (owner, October 20, 2026)."""
    days = "1 day" if days_left == 1 else f"{days_left} days"
    return Message(
        to=to,
        subject=f"A friendly reminder: {days} left to keep your Qash account",
        text=(
            f"Just a friendly note: your Qash account stays open for {days} more, until "
            f"{delete_on}.\n\n"
            + (
                "Your household's shared plan has ended, so this goes to both of you. Either of "
                "you can pick a plan that covers you both.\n\n"
                if shared
                else ""
            )
            + f"Keep going: {link}\n\n"
            "Or download your data in the app (Me → Download all my data). Either way, what's "
            "on your device stays there until you decide.\n"
        ),
    )


def household_cover_ended_message(
    to: str, delete_on: str, link: str, *, switched: bool = False
) -> Message:
    """The household's shared plan no longer covers this person: they left the household, or
    the partner whose plan it is left or closed their account (owner decision, October 29,
    2026; invariant 54), or (`switched`) that partner moved to a plan without household
    (invariant 69). Their own 7 days start now."""
    why = (
        "The plan that covered you both changed to one that doesn't include your household, so "
        "it doesn't cover you any more. Nothing has been deleted.\n\n"
        if switched
        else "You're no longer in a household with the person whose plan covered you both, so "
        "that plan doesn't cover you any more. Nothing has been deleted.\n\n"
    )
    return Message(
        to=to,
        subject="Your household's plan no longer covers you",
        text=(
            why + f"Keep going with a plan of your own: {link}\n\n"
            "Or take your data with you: open the app, then Me → Download all my data.\n\n"
            f"Your account stays open until {delete_on}. After that we close it, and what's on "
            "your device stays there until you choose to download it or erase it.\n"
        ),
    )


def household_plan_ended_message(to: str, delete_on: str, link: str) -> Message:
    """The plan that covered this person in their household ended because of its holder's
    payment (owner decision, October 29, 2026): what it means for them and what they can do,
    with nothing about why."""
    return Message(
        to=to,
        subject="The plan that covered you has ended",
        text=(
            "The plan that covered you in your household has ended. Nothing has been deleted.\n\n"
            f"Pick a plan of your own within 7 days, by {delete_on}: {link}\n\n"
            "Or download your data: open the app, then Me → Download all my data.\n\n"
            f"If you do neither, we close your account on {delete_on}. What's on your device "
            "stays there until you choose to download it or erase it.\n"
        ),
    )


def account_deleted_after_plan_message(
    to: str, *, welcome_back: bool = True, shared: bool = False
) -> Message:
    """`welcome_back` False: the inbox may not buy again (a lost dispute or a fraud warning), so
    the note doesn't invite signing up again. `shared`: the household's plan ended, and both
    accounts closed together (invariant 54)."""
    again = (
        "You're welcome back any time. Sign up again on the same device and Qash offers to "
        "bring that data into your new account.\n"
        if welcome_back
        else "Questions? Write to support@qash.solutions.\n"
    )
    return Message(
        to=to,
        subject="Your Qash account has closed",
        text=(
            (
                "The plan you shared in your household ended 7 days ago, so we've closed both "
                "accounts and removed what we kept on our servers, as we said we would.\n\n"
                if shared
                else "Your Qash plan ended 7 days ago, so we've closed your account and removed "
                "what we kept on our servers, as we said we would.\n\n"
            )
            + "What's on your device is still there. Open Qash to download it or erase it, "
            "whenever you like.\n\n" + again
        ),
    )


def plan_ended_payment_returned_message(to: str, delete_on: str) -> Message:
    """A plan ended because its payment was refunded as possible fraud (October 25, 2026): the
    one note while the account stays open. No link to buy again, since this inbox may not."""
    return Message(
        to=to,
        subject="Your Qash plan has ended",
        text=(
            "We refunded the payment for your Qash plan after your bank flagged it, so the plan "
            "has ended. Nothing has been deleted.\n\n"
            "Take your data with you: open the app, then Me → Download all my data.\n\n"
            f"Your account stays open until {delete_on}. After that we close it, and what's on "
            "your device stays there until you choose to download it or erase it.\n\n"
            "Questions? Write to support@qash.solutions.\n"
        ),
    )


def founding_sold_out_message(to: str) -> Message:
    """A Founding payment that arrived after the last place went (October 24, 2026)."""
    return Message(
        to=to,
        subject="The Founding offer filled up, so we've refunded you",
        text=(
            "Thank you for wanting to be a Founding member. The last place went while your "
            "payment was going through, so we've refunded it in full, with no fee taken. It "
            "should reach your card within 5 to 10 business days.\n\n"
            "Your account is unchanged, and the Private and Connected plans are open any time "
            "from Me, then Plan.\n"
        ),
    )


def plan_link() -> str:
    """The Plan screen in the app, for emails about a plan."""
    return f"{get_settings().origins[0].rstrip('/')}/me/plan"


def bank_payment_failed_message(to: str, link: str) -> Message:
    """A US bank payment that didn't clear (October 24, 2026)."""
    return Message(
        to=to,
        subject="Your bank payment didn't go through",
        text=(
            "Your bank payment for Qash didn't go through, so your plan hasn't started and "
            "nothing was taken. This can happen when an account is closed or doesn't have "
            "enough in it.\n\n"
            f"You can try again with a card or another bank account here:\n{link}\n"
        ),
    )


def plan_paused_message(to: str, link: str) -> Message:
    """A payment was disputed with the bank (owner decision, October 24, 2026)."""
    return Message(
        to=to,
        subject="Your Qash plan is paused while a payment is disputed",
        text=(
            "Your bank told us one of your Qash payments is being disputed, so your plan is "
            "paused for now. Nothing is deleted: everything stays on your device, and you can "
            "still open the app and download your data.\n\n"
            "If the dispute is withdrawn or closed in our favour, your plan comes back by "
            "itself. If you didn't mean to dispute it, your bank can withdraw it. Questions? "
            "Reply to this email.\n\n"
            f"Your plan: {link}\n"
        ),
    )


def second_plan_refunded_message(to: str, link: str) -> Message:
    """Two payment pages were open and both were paid (October 29, 2026): the plan bought
    first stays, the second is ended at once and refunded in full. No amounts."""
    return Message(
        to=to,
        subject="We refunded a second Qash plan",
        text=(
            "You already had a Qash plan when a second one was paid for, maybe from another tab "
            "or device. You only need one, so we ended the second straight away and refunded "
            "its payment in full; a bank payment is refunded as soon as it clears. Refunds "
            "reach you within 5 to 10 business days. Your first plan carries on as it was.\n\n"
            "To switch plans or billing period, use the Plan screen. Questions? "
            "Reply to this email.\n\n"
            f"Your plan: {link}\n"
        ),
    )


def foreign_card_refunded_message(to: str, link: str) -> Message:
    """A plan paid with a card issued outside the US (owner decision, October 17, 2026;
    invariant 75): it never started, its subscription ended at once and anything charged was
    refunded in full. No amounts, nothing about the card beyond where it was issued."""
    return Message(
        to=to,
        subject="Your Qash plan didn't start",
        text=(
            "Qash takes credit or debit cards issued by a US bank (Visa, Mastercard, Amex or "
            "Discover) or a US bank account. The card you used was issued outside the US, so "
            "your plan didn't start, and anything charged has been refunded in full. Refunds "
            "reach you within 5 to 10 business days.\n\n"
            "You can choose your plan again with a US card or bank account on the Plan screen. "
            "Questions? Reply to this email.\n\n"
            f"Your plan: {link}\n"
        ),
    )


def plan_cancelled_message(
    to: str,
    link: str,
    *,
    plan: str,
    started: str,
    free_until: str | None,
    cancelled: str,
    until: str,
    charged: str | None,
    invoice_link: str | None,
    covered_by: str | None = None,
    done_on: str | None = None,
) -> Message:
    """Cancelled in the app (owner, November 24, 2026): the plan, when it started and was
    cancelled, what was charged, when it ends and that nothing more is charged, how to keep it
    and where refunds go. The same facts as "If you cancel". `charged` and `invoice_link` are
    None when Stripe couldn't be asked; the email then leaves those out."""
    rows = [
        ("Plan", plan),
        ("Started", started + (f" (free until {free_until})" if free_until else "")),
    ]
    rows.append(("Cancelled", cancelled))
    if charged is not None:
        rows.append(("Charged so far", charged))
    # Nothing charged yet reads "won't be charged", never "again" (owner, November 25, 2026).
    free_now = charged == "$0.00"
    rows.append(
        (
            "Stays on until",
            f"{until}, free. You won't be charged."
            if free_now
            else f"{until}, already paid for. You won't be charged again.",
        )
    )
    after = (
        f"After that, {covered_by}'s plan covers you in your household."
        if covered_by
        else "After that you have 7 days to subscribe again or download your data, then your "
        "account and data are deleted."
    )
    keep = f"Changed your mind? Tap Keep my plan on the Plan screen before {until}."
    # With nothing paid there is nothing to refund, so no refund line at all.
    refunds = (
        []
        if free_now
        else [
            "Cancelling doesn't refund what you've already paid. Any refund we do make goes "
            "back to the card you paid with, Apple Pay included."
        ]
    )
    first = f"You cancelled your Qash plan. It stays on until {until}."
    return _plan_message(
        to,
        "Your Qash plan is cancelled",
        first,
        rows,
        [after, keep, *refunds],
        [("Keep my plan", link)],
        link,
        invoice_link,
        security_line(done_on),
    )


def security_line(done_on: str | None) -> str:
    """The last paragraph of every plan email: where it was done, and what to do if it wasn't
    you. A change Stripe told us about (a purchase) has no device to name."""
    if done_on is None:
        return "Didn't do this? Reply to this email and we'll sort it out."
    return (
        f"This was done on {done_on}. If it wasn't you, [open Sign-in & security in Qash]"
        f"({security_link()}) and sign out the device you don't recognise."
    )


def _plan_message(
    to: str,
    subject: str,
    first: str,
    rows: list[tuple[str, str]],
    notes: list[str],
    actions: list[tuple[str, str]],
    link: str,
    invoice_link: str | None,
    fine_print: str,
) -> Message:
    """One plan email (owner, November 24, 2026): what happened in one line, then a table of
    the plan, the money and the dates, then what to know, the buttons and where it was done."""
    rows = [("Account", to), *rows]  # which account this was (owner, November 25, 2026)
    table = "\n".join(f"{k}: {v}" for k, v in rows)
    links = f"Your plan: {link}\n" + (f"Your invoices: {invoice_link}\n" if invoice_link else "")
    if invoice_link:
        actions = [*actions, ("View your invoices", invoice_link)]
    prose = "\n\n".join(n for n in notes if n)
    return Message(
        to=to,
        subject=subject,
        text=f"{first}\n\n{table}\n\n{plain(prose)}\n\n{links}\n{with_urls(fine_print)}\n",
        rows=tuple(rows),
        actions=tuple(actions),
        html_text=f"{first}\n\n{prose}",
        fine_print=fine_print,
    )


def plan_subscribed_message(
    to: str,
    link: str,
    *,
    plan: str,
    price: str,
    started: str,
    free_until: str | None,
    next_charge: str,
    every: str,
    invoice_link: str | None,
) -> Message:
    """A renewing plan bought (the checkout webhook): the plan, the price, the free days left
    and the first charge, and that it renews until cancelled."""
    rows = [("Plan", plan), ("Price", price), ("Started", started)]
    if free_until:
        rows.append(("Free until", free_until))
    rows += [("Next charge", next_charge), ("Renews", f"Every {every} until you cancel")]
    return _plan_message(
        to,
        f"You're subscribed to Qash {plan.split(' · ')[0]}",
        "Thanks for subscribing. Your plan is on.",
        rows,
        [
            f"[Cancel any time]({link}) on the Plan screen; your plan runs to the end of the "
            "period you paid for, and cancelling refunds nothing.",
        ],
        [("Your plan", link)],
        link,
        invoice_link,
        security_line(None),
    )


def founding_subscribed_message(
    to: str,
    link: str,
    *,
    price: str,
    started: str,
    until: str,
    years: int,
    invoice_link: str | None,
) -> Message:
    rows = [
        ("Plan", f"Founding member: {years} years of Connected"),
        ("Paid", f"{price} once"),
        ("Started", started),
        ("Runs until", until),
        ("Renews", "Never. Before it ends, you pick a plan."),
    ]
    return _plan_message(
        to,
        "You're a Qash founding member",
        "Thanks for being one of our first members. Connected is on.",
        rows,
        [],
        [("Your plan", link)],
        link,
        invoice_link,
        security_line(None),
    )


def plan_kept_message(
    to: str,
    link: str,
    *,
    plan: str,
    price: str,
    next_charge: str,
    every: str,
    invoice_link: str | None,
    done_on: str,
) -> Message:
    """Keep my plan after cancelling: it renews again, when and for how much."""
    rows = [
        ("Plan", plan),
        ("Price", price),
        ("Next charge", next_charge),
        ("Renews", f"Every {every} until you cancel"),
    ]
    return _plan_message(
        to,
        "Your Qash plan will renew",
        "You kept your Qash plan. It renews as before.",
        rows,
        [
            f"[Cancel any time]({link}) on the Plan screen; your plan runs to the end of the "
            "period you paid for.",
        ],
        [("Your plan", link)],
        link,
        invoice_link,
        security_line(done_on),
    )


def plan_switched_message(
    to: str,
    link: str,
    *,
    was: str,
    now: str,
    today: str,
    then: str,
    every: str,
    disconnected: bool,
    invoice_link: str | None,
    done_on: str,
) -> Message:
    """A switch in the app: from what to what, what today cost or left as credit, then what."""
    rows = [
        ("Was", was),
        ("Now", now),
        ("Today", today),
        ("Then", then),
        ("Renews", f"Every {every} until you cancel"),
    ]
    banks = (
        f"{now.split(' · ')[0]} doesn't link banks, so your linked banks were disconnected. "
        "Your accounts and entries stay on this device."
        if disconnected
        else ""
    )
    return _plan_message(
        to,
        f"Your Qash plan is now {now.split(',')[0]}",
        f"You switched your Qash plan. {now.split(' · ')[0]} starts now.",
        rows,
        [banks],
        [("Your plan", link)],
        link,
        invoice_link,
        security_line(done_on),
    )


def tester_plan_message(to: str, link: str, *, plan: str | None, done_on: str) -> Message:
    """Tester tools (admins only): which plan is on now, and that nothing was charged."""
    if plan is None:
        first = "Tester tools are off. You're back on your real plan."
        rows = [("Now", "Your real plan"), ("Charged", "Nothing")]
    else:
        first = f"Tester tools: you're testing {plan} for free."
        rows = [("Testing", plan), ("Charged", "Nothing; Stripe isn't involved")]
    return _plan_message(
        to,
        "Your test plan changed",
        first,
        rows,
        ["Your real plan, its charges and its dates didn't change."],
        [("Your plan", link)],
        link,
        None,
        security_line(done_on),
    )


def feedback_message(
    to: str,
    text: str,
    *,
    from_email: str,
    name: str | None,
    screen: str,
    device: str | None,
    plan: str,
) -> Message:
    """Send feedback (invariant 129): a person's own words to the admins, with where they were."""
    who = f"{name} ({from_email})" if name else from_email
    rows = (("From", who), ("Screen", screen), ("Device", device or "Unknown"), ("Plan", plan))
    return Message(
        to=to,
        subject=f"Qash feedback from {name or from_email}",
        text="\n".join(f"{k}: {v}" for k, v in rows) + f"\n\n{text}\n",
        rows=rows,
        html_text=text,
    )


def tester_pass_message(to: str, link: str, *, days: int) -> Message:
    """A tester pass (invariant 128): the admin invited this address to try Qash free."""
    return Message(
        to=to,
        subject="You're invited to test Qash",
        text=(
            f"Qash: {TAGLINE}\n\n"
            f"You're invited to try Qash free for {days} days while we test it. No card "
            "needed.\n\n"
            f"Install it here, then sign up with this email address ({to}):\n{link}\n\n"
            "Please try to split a bill with a friend too. They join free, and it's the part "
            "we most want to hear about.\n\n"
            "Please tell us what works and what doesn't. In the app, tap the round button "
            "with your initial, then Help & legal, then Send feedback.\n"
        ),
    )


def plan_resumed_message(to: str, link: str) -> Message:
    return Message(
        to=to,
        subject="Your Qash plan is back",
        text=(
            "The payment dispute is closed, and your Qash plan is back, just as you left it.\n\n"
            f"Your plan: {link}\n"
        ),
    )


def household_plan_paused_message(to: str, link: str) -> Message:
    """The partner of someone whose payment is disputed (invariant 54): the plan they share is
    paused too. It says why only as "its payment", since the payment is the other person's."""
    return Message(
        to=to,
        subject="Your household's Qash plan is paused",
        text=(
            "The plan you share in your household is paused for now, while a question about its "
            "payment is settled with the bank. Nothing is deleted: everything stays on your "
            "device, and you can still open the app and download your data.\n\n"
            "When it's settled, the plan comes back for both of you by itself.\n\n"
            f"Your plan: {link}\n"
        ),
    )


def household_plan_resumed_message(to: str, link: str) -> Message:
    return Message(
        to=to,
        subject="Your household's Qash plan is back",
        text=(
            "The plan you share in your household is back, for both of you, just as you left "
            f"it.\n\nYour plan: {link}\n"
        ),
    )


def plan_ended_dispute_lost_message(to: str, link: str) -> Message:
    """A dispute decided for the person (owner decision, October 25, 2026): the plan has ended,
    the account stays open, and nothing is deleted because of it. `link` is unused: there is
    no plan to buy (the inbox may not buy again); the signature matches the other notes."""
    del link
    return Message(
        to=to,
        subject="Your Qash plan has ended",
        text=(
            "Your bank decided the payment dispute in your favour and returned the money, so "
            "your Qash plan has ended and won't be charged again.\n\n"
            "Nothing has been deleted, and your account stays open. You can download your data "
            "any time (Me → Download all my data), or delete your account whenever you like.\n\n"
            "Questions? Write to support@qash.solutions.\n"
        ),
    )


def fraud_refund_message(to: str, link: str) -> Message:
    """The card's bank flagged a payment as possibly not made by the cardholder, so it was
    refunded in full and the plan ended (owner decision, October 24, 2026)."""
    return Message(
        to=to,
        subject="We refunded a Qash payment and ended your plan",
        text=(
            "The bank that issued the card used for your Qash plan told us the payment may not "
            "have been made by the cardholder. To be safe, we refunded it in full and ended the "
            "plan. Nothing is deleted: everything stays on your device, and you can still open "
            "the app and download your data.\n\n"
            "If the payment was yours, reply to this email and we'll sort it out with you.\n\n"
            f"Your plan: {link}\n"
        ),
    )


def fraud_admin_message(to: str, warning_id: str) -> Message:
    """To the admins: a payment refunded on an early fraud warning (no amounts, no names)."""
    return Message(
        to=to,
        subject="A Qash payment was refunded on a fraud warning",
        text=(
            f"The card's bank sent an early fraud warning ({warning_id}). The payment was "
            "refunded in full, the plan ended, and the card and inbox can't buy again. Nothing "
            "to answer in the Stripe Dashboard.\n"
        ),
    )


def dispute_admin_message(to: str, dispute_id: str, *, matched: bool = True) -> Message:
    """To the admins: a dispute to answer in the Stripe Dashboard (no amounts, no names).
    `matched`: whether the app found the plan it paid for; Stripe wants evidence either way."""
    what = (
        "The plan it paid for is paused."
        if matched
        else "No current Qash plan matches it (it may already be refunded, refused, or the "
        "account deleted), so nothing changed in the app."
    )
    return Message(
        to=to,
        subject="A Qash payment was disputed",
        text=(
            f"A payment was disputed ({dispute_id}). {what} Respond with evidence in the "
            "Stripe Dashboard before its deadline.\n"
        ),
    )
