import "./yourmoney.css";
import { Button, Card } from "@stackd/ui";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { ExpectedSheet } from "../insights/ExpectedSheet.tsx";
import { type Flag, useWatchOut } from "./useWatchOut.ts";
import type { YourMoneyView } from "./useYourMoney.ts";

/**
 * Watch out and Going well (owner, December 6, 2026; shared with Where it went, December 15,
 * 2026: "show where expenses are increasing, what to watch out for"): at most three flags from
 * the rules the app already has, each with one thing to do, and what's going well. From the
 * person's own data; education, not advice. A category above usual also offers "It's expected"
 * (or "It's fine" for everyday spending), which stops flagging it.
 */
export function WatchOutCards({ today, money }: { today: string; money: YourMoneyView }) {
  const navigate = useNavigate();
  const watch = useWatchOut(today, money);
  const [expecting, setExpecting] = useState<Flag["expect"] | null>(null);
  return (
    <>
      {watch.ready ? (
        <Card as="div" role="group" aria-label="Watch out" className="ym-watch">
          <Word>{watch.flags.length ? "Review" : "All good"}</Word>
          {watch.flags.length ? (
            <ul className="ym-flags">
              {watch.flags.map((f) => (
                <li key={f.id}>
                  <p className="ym-flag__title">{f.title}</p>
                  <p className="ym-flag__line">{f.line}</p>
                  {f.question ? <p className="ym-flag__line">{f.question}</p> : null}
                  <div className="ym-flag__actions">
                    <Button
                      size="sm"
                      onClick={() =>
                        navigate(f.to, f.state === undefined ? undefined : { state: f.state })
                      }
                    >
                      {f.action}
                    </Button>
                    {f.expect ? (
                      <Button size="sm" variant="secondary" onClick={() => setExpecting(f.expect)}>
                        {f.expect.label}
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nothing needs a look right now.</p>
          )}
          <p className="card-source">From your own data. Not advice.</p>
        </Card>
      ) : null}
      {expecting ? (
        <ExpectedSheet
          categoryId={expecting.categoryId}
          name={expecting.name}
          onClose={() => setExpecting(null)}
        />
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
    </>
  );
}
