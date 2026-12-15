import { type ReactNode, useRef, useState } from "react";
import { APP_NAME } from "../../lib/brand.ts";
import "./slides.css";

/**
 * What Qash does, in five slides (owner, December 14, 2026, after Monarch's sign-up carousel and
 * its teardown: one idea a slide, a slide on linking, "No ads" said plainly). On the Welcome
 * screen for someone new, swiped or stepped through; Get started stays on screen under every
 * slide, so nothing stands between a person and the app. Every number is made up.
 */
const SLIDES: Array<{ id: string; title: string; line: string; picture: ReactNode }> = [
  {
    id: "all",
    title: "All your money, one place",
    line: "Banks, cards, loans and investments together.",
    picture: <AllPicture />,
  },
  {
    id: "link",
    title: "Link your bank in a minute",
    line: "Read-only. We can never move money.",
    picture: <LinkPicture />,
  },
  {
    id: "where",
    title: "Know where your money goes",
    line: "Money in, money out, and what's left.",
    picture: <WherePicture />,
  },
  {
    id: "ahead",
    title: "See what's coming",
    line: "Bills, paydays and goals on one timeline.",
    picture: <AheadPicture />,
  },
  {
    id: "private",
    title: "Private by design",
    line: "No ads. We never sell your data.",
    picture: <PrivatePicture />,
  },
];

export function WelcomeSlides() {
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const go = (i: number) => {
    const next = Math.max(0, Math.min(SLIDES.length - 1, i));
    setAt(next);
    const el = track.current;
    if (el && typeof el.scrollTo === "function") {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollTo({ left: next * el.clientWidth, behavior: reduce ? "auto" : "smooth" });
    }
  };
  return (
    <section
      className="slides"
      aria-roledescription="carousel"
      aria-label={`What ${APP_NAME} does`}
    >
      <div
        className="slides__track"
        ref={track}
        // A swipe snaps to the next slide; the buttons below step for a keyboard.
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth > 0) setAt(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {SLIDES.map((s, i) => (
          // biome-ignore lint/a11y/useSemanticElements: the WAI-ARIA carousel's slide is a group.
          <div
            key={s.id}
            className="slides__slide"
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${SLIDES.length}`}
            aria-hidden={i !== at}
          >
            <div className="slides__picture" aria-hidden="true">
              {s.picture}
            </div>
            <h2 className="slides__title">{s.title}</h2>
            <p className="slides__line">{s.line}</p>
          </div>
        ))}
      </div>
      <div className="slides__nav">
        <button
          type="button"
          className="slides__arrow"
          aria-label="Previous"
          disabled={at === 0}
          onClick={() => go(at - 1)}
        >
          ‹
        </button>
        <div className="slides__dots">
          {SLIDES.map((s, i) => (
            <button
              key={s.id}
              type="button"
              className={`slides__dot${i === at ? " slides__dot--on" : ""}`}
              aria-label={`Slide ${i + 1}: ${s.title}`}
              aria-current={i === at ? "true" : undefined}
              onClick={() => go(i)}
            />
          ))}
        </div>
        <button
          type="button"
          className="slides__arrow"
          aria-label="Next"
          disabled={at === SLIDES.length - 1}
          onClick={() => go(at + 1)}
        >
          ›
        </button>
      </div>
    </section>
  );
}

function Row({
  name,
  amount,
  tone,
}: {
  name: string;
  amount: string;
  tone: "in" | "out" | "plain";
}) {
  return (
    <div className="pic-row">
      <span className={`pic-row__dot pic-row__dot--${tone}`} />
      <span className="pic-row__name">{name}</span>
      <span className={`pic-row__amount${tone === "out" ? " pic-row__amount--out" : ""}`}>
        {amount}
      </span>
    </div>
  );
}

function AllPicture() {
  return (
    <div className="pic pic--stack">
      <Row name="Checking" amount="$3,240" tone="in" />
      <Row name="Credit card" amount="−$820" tone="out" />
      <Row name="Investments" amount="$12,400" tone="plain" />
      <div className="pic-total">
        <span>All together</span>
        <strong>$14,820</strong>
      </div>
    </div>
  );
}

function LinkPicture() {
  return (
    <div className="pic pic--link">
      <span className="pic-bubble">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="30" height="30">
          <path d="M3 10l9-5 9 5M5 10v8m4-8v8m6-8v8m4-8v8M3 20h18" />
        </svg>
        Your bank
      </span>
      <span className="pic-wire">
        <span className="pic-lock">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22">
            <path d="M7 11V8a5 5 0 0110 0v3M6 11h12v9H6z" />
          </svg>
        </span>
        <span className="pic-tag">Read-only</span>
      </span>
      <span className="pic-bubble pic-bubble--app">
        <span className="pic-q">Q</span>
        {APP_NAME}
      </span>
    </div>
  );
}

function WherePicture() {
  const parts: Array<[string, number]> = [
    ["Fixed", 55],
    ["Savings", 5],
    ["Investing", 15],
    ["Fun", 25],
  ];
  return (
    <div className="pic pic--where">
      <div className="pic-bar">
        <span>In</span>
        <span className="pic-bar__track">
          <span className="pic-bar__fill pic-bar__fill--in" style={{ width: "100%" }} />
        </span>
      </div>
      <div className="pic-bar">
        <span>Out</span>
        <span className="pic-bar__track">
          <span className="pic-bar__fill pic-bar__fill--out" style={{ width: "72%" }} />
        </span>
      </div>
      <div className="pic-split">
        {parts.map(([name, pct]) => (
          <span
            key={name}
            className={`pic-split__part pic-split__part--${name.toLowerCase()}`}
            style={{ flexGrow: pct }}
          />
        ))}
      </div>
      <div className="pic-legend">
        {parts.map(([name]) => (
          <span key={name}>
            <i className={`pic-key pic-split__part--${name.toLowerCase()}`} /> {name}
          </span>
        ))}
      </div>
    </div>
  );
}

function AheadPicture() {
  // A made-up 30 days: dips on bills, steps up on two paydays.
  const pts = [60, 58, 50, 48, 47, 44, 70, 68, 66, 52, 50, 49, 47, 45, 72, 70, 67, 66, 55, 53];
  const w = 280;
  const h = 96;
  const step = w / (pts.length - 1);
  const y = (v: number) => h - (v / 80) * h;
  const d = pts
    .map((v, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${y(v).toFixed(1)}`)
    .join(" ");
  return (
    <div className="pic pic--ahead">
      <svg aria-hidden="true" viewBox={`0 0 ${w} ${h + 8}`} className="pic-line">
        <line x1="0" x2={w} y1={y(40)} y2={y(40)} className="pic-line__cushion" />
        <path d={d} className="pic-line__path" />
        {[6, 14].map((i) => (
          <circle key={i} cx={i * step} cy={y(pts[i] ?? 0)} r="5" className="pic-line__pay" />
        ))}
        {[2, 9, 18].map((i) => (
          <circle key={i} cx={i * step} cy={y(pts[i] ?? 0)} r="4" className="pic-line__bill" />
        ))}
      </svg>
      <div className="pic-legend">
        <span>
          <i className="pic-key pic-key--pay" /> Payday
        </span>
        <span>
          <i className="pic-key pic-key--bill" /> Bill
        </span>
      </div>
    </div>
  );
}

function PrivatePicture() {
  return (
    <div className="pic pic--private">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="72" height="72" className="pic-shield">
        <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
        <path d="M8.5 12l2.5 2.5 4.5-5" className="pic-shield__check" />
      </svg>
      <div className="pic-chips">
        <span>No ads</span>
        <span>Never sold</span>
        <span>Read-only</span>
      </div>
    </div>
  );
}
