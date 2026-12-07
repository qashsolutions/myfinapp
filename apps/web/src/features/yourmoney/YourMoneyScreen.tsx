import "./yourmoney.css";
import { Button, Card } from "@stackd/ui";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { formatCents, formatDate, todayIso } from "../../lib/format.ts";
import { useBoxWidth } from "../../lib/useBoxWidth.ts";
import { HeroBars } from "../home/HomeVisuals.tsx";
import { GROUP_LABEL } from "../networth/useNetWorth.ts";
import { useWatchOut } from "./useWatchOut.ts";
import { type MoneyMonth, useYourMoney } from "./useYourMoney.ts";

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (ym: string) => `${SHORT[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const signed = (cents: number) => `${cents >= 0 ? "▲" : "▼"} ${formatCents(Math.abs(cents))}`;

/**
 * Your money (owner, December 6, 2026): how everything you own adds up first, then this
 * month's in, out and kept, then at most three red flags each with one thing to do, what's
 * going well, and every month since your oldest data. Education, not advice.
 */
export function YourMoneyScreen() {
  const today = todayIso();
  const navigate = useNavigate();
  const money = useYourMoney(today);
  const watch = useWatchOut(today, money);
  const summary = money.worth.summary;
  const hasWorth = (money.worth.rows ?? []).some((r) => r.included && (r.valueCents ?? 0) !== 0);
  const now = money.months[0] ?? null;

  return (
    <>
      <ScreenHeader title="Your money" actions={null} />
      <div className="ym">
        <Card as="div" role="group" aria-label="What you're worth" className="ym-worth">
          {!hasWorth ? (
            <>
              <Word>Start</Word>
              <p className="sk-card__hero sk-card__hero--empty">See it all add up</p>
              <p>Add what you own and owe.</p>
              <Button onClick={() => navigate("/net-worth")}>Add what you own</Button>
            </>
          ) : (
            <>
              <Word>
                {money.changeSince === null ? "Today" : money.changeSince >= 0 ? "Up" : "Down"}
              </Word>
              <p className="sk-card__hero">
                {formatCents(summary?.net_cents ?? 0)}{" "}
                <span className="sk-card__hero-unit">you're worth</span>
              </p>
              <p className="ym-change">
                {money.changeSince !== null && money.since
                  ? `${signed(money.changeSince)} since ${formatDate(money.since)}`
                  : "Your history starts today."}
                {money.changeMonth !== null ? ` · ${signed(money.changeMonth)} this month` : ""}
              </p>
              {money.addedLater ? (
                <p className="auth__fineprint">Includes things you added since.</p>
              ) : null}
              <WorthLine points={money.points.map((p) => p.net_cents)} />
              <ul className="ym-groups" aria-label="What adds up">
                {(summary?.groups ?? [])
                  .filter((g) => g.total_cents !== 0)
                  .map((g) => (
                    <li key={`${g.kind}:${g.group}`} className={`ym-group ym-group--${g.kind}`}>
                      <span>{GROUP_LABEL[g.group] ?? g.group}</span>
                      <strong>
                        {g.kind === "debt" ? "−" : ""}
                        {formatCents(Math.abs(g.total_cents))}
                      </strong>
                    </li>
                  ))}
              </ul>
              <Button size="sm" variant="secondary" onClick={() => navigate("/net-worth")}>
                See net worth
              </Button>
            </>
          )}
        </Card>

        {now ? (
          <Card as="div" role="group" aria-label="This month" className="ym-month">
            <Word>{now.kept_cents >= 0 ? "Kept" : "Over"}</Word>
            <p className="sk-card__hero">
              {formatCents(Math.abs(now.kept_cents))}{" "}
              <span className="sk-card__hero-unit">
                {now.kept_cents >= 0 ? "kept" : "over"} in {monthName(now.month)}
              </span>
            </p>
            <HeroBars inCents={now.in_cents} outCents={now.out_cents} />
            <p className="ym-split">
              In {formatCents(now.in_cents)} · Out {formatCents(now.out_cents)}
            </p>
            <p className="ym-split">
              Fixed {formatCents(now.fixed_cents)} · Everyday {formatCents(now.everyday_cents)} ·
              Put away {formatCents(now.put_away_cents)}
            </p>
          </Card>
        ) : null}

        {watch.ready ? (
          <Card as="div" role="group" aria-label="Watch out" className="ym-watch">
            <Word>{watch.flags.length ? "Review" : "All good"}</Word>
            {watch.flags.length ? (
              <ul className="ym-flags">
                {watch.flags.map((f) => (
                  <li key={f.id}>
                    <p className="ym-flag__title">{f.title}</p>
                    <p className="ym-flag__line">{f.line}</p>
                    <Button size="sm" onClick={() => navigate(f.to)}>
                      {f.action}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Nothing needs a look right now.</p>
            )}
          </Card>
        ) : null}

        {watch.good.length ? (
          <Card as="div" role="group" aria-label="Going well" className="ym-good">
            <Word>Up</Word>
            <ul className="ym-goods">
              {watch.good.map((g) => (
                <li key={g.id}>✓ {g.line}</li>
              ))}
            </ul>
          </Card>
        ) : null}

        {money.totals && money.months.length ? (
          <Card as="div" role="group" aria-label="Month by month" className="ym-months">
            <Word>{money.totals.kept_cents >= 0 ? "Kept" : "Over"}</Word>
            <p className="ym-since">
              Since {money.since ? formatDate(money.since) : "you started"}:{" "}
              {formatCents(Math.abs(money.totals.kept_cents))}{" "}
              {money.totals.kept_cents >= 0 ? "kept" : "over"}.
            </p>
            <dl className="ym-totals">
              <div>
                <dt>In</dt>
                <dd>{formatCents(money.totals.in_cents)}</dd>
              </div>
              <div>
                <dt>Fixed</dt>
                <dd>{formatCents(money.totals.fixed_cents)}</dd>
              </div>
              <div>
                <dt>Everyday</dt>
                <dd>{formatCents(money.totals.everyday_cents)}</dd>
              </div>
              <div>
                <dt>Put away</dt>
                <dd>{formatCents(money.totals.put_away_cents)}</dd>
              </div>
              <div>
                <dt>Invested</dt>
                <dd>{formatCents(money.totals.invested_cents)}</dd>
              </div>
            </dl>
            <table className="ym-table">
              <caption className="sr-only">Each month: in, out and kept</caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col">In</th>
                  <th scope="col">Out</th>
                  <th scope="col">Kept</th>
                </tr>
              </thead>
              <tbody>
                {money.months.map((m) => (
                  <MonthRow
                    key={m.month}
                    m={m}
                    onOpen={() => navigate(`/money?month=${m.month}`)}
                  />
                ))}
              </tbody>
            </table>
          </Card>
        ) : null}
        <p className="auth__fineprint">From your own data. Education, not advice.</p>
      </div>
    </>
  );
}

function MonthRow({ m, onOpen }: { m: MoneyMonth; onOpen: () => void }) {
  return (
    <tr>
      <th scope="row">
        <button type="button" className="ym-link" onClick={onOpen}>
          {monthName(m.month)}
          {m.partial ? " (part)" : ""}
        </button>
      </th>
      <td>{formatCents(m.in_cents)}</td>
      <td>{formatCents(m.out_cents)}</td>
      <td className={m.kept_cents >= 0 ? "ym-kept" : "ym-over"}>
        {m.kept_cents < 0 ? "−" : ""}
        {formatCents(Math.abs(m.kept_cents))}
      </td>
    </tr>
  );
}

/** Net worth over time, one SVG unit per pixel (useBoxWidth). */
function WorthLine({ points }: { points: Array<number | null> }) {
  const [ref, width] = useBoxWidth(320);
  const known = points.map((p, i) => [i, p] as const).filter(([, p]) => p !== null) as Array<
    readonly [number, number]
  >;
  if (known.length < 2) return null;
  const height = 64;
  const values = known.map(([, v]) => v);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const x = (i: number) => (i / (points.length - 1)) * (width - 4) + 2;
  const y = (v: number) => height - 4 - ((v - lo) / span) * (height - 8);
  const d = known.map(([i, v], k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  return (
    <div ref={ref} className="ym-line" aria-hidden="true">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <path d={d.join(" ")} fill="none" stroke="var(--c-a1)" strokeWidth="2.5" />
      </svg>
    </div>
  );
}
