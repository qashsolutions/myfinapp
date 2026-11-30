import "../auth/auth.css";
import "../entries/entries.css";
import "../groups/groups.css";

import { Button, Card, Sheet, Toggle } from "@stackd/ui";
import { useCallback, useEffect, useId, useState } from "react";
import { Link } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import type { NotificationSettingsOut } from "../../data/api.ts";
import { addDaysIso } from "../../lib/dates.ts";
import { todayIso } from "../../lib/format.ts";
import { parseWholeNumber } from "../../lib/ownValues.ts";
import {
  needsHomeScreen,
  pushOnHere,
  pushOutcomeText,
  unsubscribeFromPush,
} from "../../pwa/pushSubscribe.ts";
import { BudgetAlertOptions } from "../budget/BudgetAlertOptions.tsx";
import { ChipsOrOwn, ChoiceChips } from "../goals/CustomValueSheet.tsx";
import { NotificationPrePrompt } from "./NotificationPrePrompt.tsx";
import {
  clockText,
  DAY_NAMES,
  DIGEST_TYPES,
  TYPE_COPY,
  useNotificationSettings,
} from "./useNotifications.ts";

/** The server takes a pause of up to a year (routers/notifications.py MAX_PAUSE_DAYS). */
const MAX_PAUSE_DAYS = 365;

/** Paused through the end of `day` (YYYY-MM-DD) on this device's clock, as the instant after. */
function pauseUntil(day: string): string {
  return new Date(`${addDaysIso(day, 1)}T00:00:00`).toISOString();
}

const TYPE_ORDER = [
  "upcoming_expense",
  "shortfall_risk",
  "challenge_checkin",
  "goal_behind_pace",
  "budget_pace",
  "debt_growing",
  "milestone_reached",
  "group_activity",
  "split_activity",
  "weekly_recap",
];

/**
 * Me → Alerts (mockup F6Notify; one row per alert, November 30, 2026): push on this device as
 * one word (On / Off / Paused); what you get, one row per type with its summary line, its
 * switch and, while on, Options, which opens its "when" choices in a sheet (low balance,
 * milestones and group activity: as it happens or one daily summary); how often (quiet
 * hours, the daily maximum, pause all) as three rows with a sheet each; and the always-on
 * security alerts note.
 */
export function NotificationSettings() {
  const ids = useId();
  const { data, error, update, refresh } = useNotificationSettings();
  const [prePrompt, setPrePrompt] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // The type whose options sheet is open, and the How often sheet.
  const [options, setOptions] = useState<string | null>(null);
  const [often, setOften] = useState<"quiet" | "max" | "pause" | null>(null);
  // This browser's own subscription (invariant 93); null in the native shell, or until known.
  const [here, setHere] = useState<boolean | null | undefined>(undefined);
  const checkHere = useCallback(async () => {
    try {
      setHere(await pushOnHere());
    } catch {
      setHere(false);
    }
  }, []);
  useEffect(() => {
    void checkHere();
  }, [checkHere]);

  if (!data) {
    return (
      <>
        <ScreenHeader title="Alerts" actions={null} back="/me" />
        {error ? (
          <Card>
            <p>Couldn't load your notification settings. Try again when online.</p>
          </Card>
        ) : (
          <p className="sr-only" role="status">
            Loading
          </p>
        )}
      </>
    );
  }
  const prefs = data.prefs as NotificationSettingsOut["prefs"];
  const s = data.settings;
  const paused = s.paused_until && new Date(s.paused_until) > new Date();

  /** As it happens, or held for one daily summary at a chosen time. */
  function deliveryFor(kind: string) {
    const p = prefs[kind];
    const daily = p?.delivery === "daily";
    return (
      <>
        <p className="auth__label">Send</p>
        <ChoiceChips
          name={`${ids}-${kind}-delivery`}
          options={[
            ["instant", "As it happens"],
            ["daily", "One daily summary"],
          ]}
          value={daily ? "daily" : "instant"}
          onPick={(v) => void update({ prefs: { [kind]: { delivery: v as "instant" | "daily" } } })}
        />
        {daily ? (
          <label className="auth__field">
            <span className="auth__label">Summary time</span>
            <input
              className="auth__input"
              type="time"
              defaultValue={p?.time_of_day ?? "19:00"}
              onBlur={(e) =>
                e.target.value &&
                void update({ prefs: { [kind]: { time_of_day: e.target.value } } })
              }
            />
          </label>
        ) : null}
      </>
    );
  }

  /** The "when" choices for a type that has them, shown under it while it is on. */
  function whenFor(kind: string) {
    if (DIGEST_TYPES.includes(kind)) return deliveryFor(kind);
    switch (kind) {
      case "upcoming_expense":
        return (
          <>
            <ChipsOrOwn
              name={`${ids}-lead`}
              legend="Days before"
              options={[
                ["1", "1 day"],
                ["3", "3 days"],
                ["7", "7 days"],
              ]}
              value={String(prefs.upcoming_expense?.lead_days ?? 3)}
              onPick={(v) => void update({ prefs: { upcoming_expense: { lead_days: Number(v) } } })}
              own={{
                label: "Your own number of days before, 0 to 14",
                placeholder: "Or your own: 0 to 14",
                parse: (t) => {
                  const n = parseWholeNumber(t, 0, 14);
                  return n === null
                    ? { error: "Pick a number from 0 to 14." }
                    : { value: String(n) };
                },
              }}
            />
            <label className="auth__field">
              <span className="auth__label">Alert time</span>
              <input
                className="auth__input"
                type="time"
                defaultValue={prefs.upcoming_expense?.time_of_day ?? "09:00"}
                onBlur={(e) =>
                  e.target.value &&
                  void update({ prefs: { upcoming_expense: { time_of_day: e.target.value } } })
                }
              />
            </label>
          </>
        );
      case "challenge_checkin":
        return (
          <>
            <label className="auth__field">
              <span className="auth__label">Reminder time</span>
              <input
                className="auth__input"
                type="time"
                defaultValue={prefs.challenge_checkin?.time_of_day ?? "19:30"}
                onBlur={(e) =>
                  e.target.value &&
                  void update({ prefs: { challenge_checkin: { time_of_day: e.target.value } } })
                }
              />
            </label>
          </>
        );
      case "goal_behind_pace":
        return (
          <ChipsOrOwn
            name={`${ids}-periods`}
            legend="Alert after"
            options={[
              ["1", "1 missed period"],
              ["2", "2 missed periods"],
            ]}
            value={String(prefs.goal_behind_pace?.threshold ?? 1)}
            onPick={(v) => void update({ prefs: { goal_behind_pace: { threshold: Number(v) } } })}
            own={{
              label: "Your own number of missed periods, 1 to 4",
              placeholder: "Or your own: 1 to 4",
              parse: (t) => {
                const n = parseWholeNumber(t, 1, 4);
                return n === null ? { error: "Pick a number from 1 to 4." } : { value: String(n) };
              },
            }}
          />
        );
      case "budget_pace":
        return (
          <>
            <BudgetAlertOptions prefs={prefs} update={update} />
            <p className="auth__hint">Pick lines under Budget → Adjust budget alerts.</p>
          </>
        );
      case "debt_growing":
        return (
          <>
            <label className="auth__field">
              <span className="auth__label">Card alert time</span>
              <input
                className="auth__input"
                type="time"
                defaultValue={prefs.debt_growing?.time_of_day ?? "09:00"}
                onBlur={(e) =>
                  e.target.value &&
                  void update({ prefs: { debt_growing: { time_of_day: e.target.value } } })
                }
              />
            </label>
            <p className="auth__hint">
              Once a month per card. Never an amount.{" "}
              <Link to="/bills?tab=debt" className="auth__link">
                See your payoff plan
              </Link>
            </p>
          </>
        );
      case "weekly_recap":
        return (
          <>
            <p className="auth__label">Day</p>
            <ChoiceChips
              name={`${ids}-day`}
              options={DAY_NAMES.map((d, i) => [String(i), d])}
              value={String(Number((prefs.weekly_recap?.days ?? "0").split(",")[0]))}
              onPick={(v) => void update({ prefs: { weekly_recap: { days: v } } })}
            />
            <label className="auth__field">
              <span className="auth__label">Time</span>
              <input
                className="auth__input"
                type="time"
                defaultValue={prefs.weekly_recap?.time_of_day ?? "09:00"}
                onBlur={(e) =>
                  e.target.value &&
                  void update({ prefs: { weekly_recap: { time_of_day: e.target.value } } })
                }
              />
            </label>
            <p className="auth__label">Send as</p>
            <ChoiceChips
              name={`${ids}-channel`}
              options={[
                ["push", "Push"],
                ["email", "Email"],
                ["both", "Both"],
              ]}
              value={prefs.weekly_recap?.channel ?? "push"}
              onPick={(v) =>
                void update({
                  prefs: { weekly_recap: { channel: v as "push" | "email" | "both" } },
                })
              }
            />
            <p className="auth__hint">
              The email has a link, never your numbers.{" "}
              <Link to="/recap" className="auth__link">
                See this week's recap
              </Link>
            </p>
          </>
        );
      default:
        return null;
    }
  }

  const pushOn = here ?? data.push.subscribed;
  const where = here === null ? "device" : "browser";
  const pausedText = paused
    ? `Paused until ${new Date(s.paused_until as string).toLocaleDateString()}`
    : "Not paused";
  const optionsCopy = options ? TYPE_COPY[options] : null;

  return (
    <>
      <ScreenHeader title="Alerts" actions={null} back="/me" />
      <Card as="section" aria-label="Push" id="alerts-push" aria-busy={here === undefined}>
        {here === undefined ? null : pushOn ? (
          <>
            <Word>{paused ? "Paused" : "On"}</Word>
            <p>{`Push is on for this ${where}.`}</p>
            {paused ? <p className="auth__hint">{`${pausedText}.`}</p> : null}
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                setNote(null);
                try {
                  await unsubscribeFromPush();
                  setNote(`Push is off for this ${where}.`);
                } catch {
                  setNote("Couldn't turn push off on this device. Try again in a minute.");
                }
                await Promise.all([refresh(), checkHere()]);
              }}
            >
              Turn off on this device
            </Button>
          </>
        ) : (
          <>
            <Word>Off</Word>
            <p>{here === null ? "Push is off on this device." : "Push is off in this browser."}</p>
            {needsHomeScreen() ? (
              <p className="auth__hint">On iPhone, add Qash to Home Screen first.</p>
            ) : null}
            {here === false && data.push.subscribed ? (
              <p className="auth__hint">It's on in another browser or device.</p>
            ) : null}
            <Button size="sm" onClick={() => setPrePrompt(true)} disabled={!data.push.available}>
              Turn on notifications
            </Button>
            {!data.push.available ? (
              <p className="auth__hint">Push isn't set up on the server yet.</p>
            ) : null}
          </>
        )}
        {note ? (
          <p className="auth__hint" role="status">
            {note}
          </p>
        ) : null}
      </Card>
      <section aria-labelledby="what-h">
        <h2 className="section-title" id="what-h">
          What you get
        </h2>
        <ul className="sk-list sk-list--card" aria-label="Alert types">
          {TYPE_ORDER.map((kind) => {
            const p = prefs[kind] ?? { enabled: false };
            const copy = TYPE_COPY[kind];
            if (!copy) return null;
            return (
              <li key={kind} className="sk-list__item alert-type" id={`alerts-${kind}`}>
                <div className="sk-row">
                  <span className="sk-row__text">
                    <span className="sk-row__label">{copy.title}</span>
                    <span className="sk-row__sublabel">{p.enabled ? copy.sub(p) : "Off"}</span>
                  </span>
                  <span className="sk-row__value alert-type__controls">
                    {p.enabled ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`${copy.title} options`}
                        onClick={() => setOptions(kind)}
                      >
                        Options
                      </Button>
                    ) : null}
                    <Toggle
                      hideLabel
                      label={`${copy.title} alerts`}
                      checked={p.enabled}
                      onChange={(checked) =>
                        void update({ prefs: { [kind]: { enabled: checked } } })
                      }
                    />
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-labelledby="often-h" id="alerts-often">
        <h2 className="section-title" id="often-h">
          How often
        </h2>
        <ul className="sk-list sk-list--card" aria-label="How often">
          <li className="sk-list__item alert-type">
            <div className="sk-row">
              <span className="sk-row__text">
                <span className="sk-row__label">Quiet hours</span>
                <span className="sk-row__sublabel">
                  {clockText(s.quiet_start)} – {clockText(s.quiet_end)}
                </span>
              </span>
              <span className="sk-row__value">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Change quiet hours"
                  onClick={() => setOften("quiet")}
                >
                  Change
                </Button>
              </span>
            </div>
          </li>
          <li className="sk-list__item alert-type">
            <div className="sk-row">
              <span className="sk-row__text">
                <span className="sk-row__label">Most per day</span>
                <span className="sk-row__sublabel">
                  {s.daily_max === 0 ? "No limit" : `${s.daily_max} · extras go in one summary`}
                </span>
              </span>
              <span className="sk-row__value">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Change most per day"
                  onClick={() => setOften("max")}
                >
                  Change
                </Button>
              </span>
            </div>
          </li>
          <li className="sk-list__item alert-type">
            <div className="sk-row">
              <span className="sk-row__text">
                <span className="sk-row__label">Pause all</span>
                <span className="sk-row__sublabel">{pausedText}</span>
              </span>
              <span className="sk-row__value">
                {paused ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void update({ settings: { pause: "none" } })}
                  >
                    Resume
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Pause all alerts"
                    onClick={() => setOften("pause")}
                  >
                    Pause
                  </Button>
                )}
              </span>
            </div>
          </li>
        </ul>
      </section>
      <Card as="section" aria-label="Security alerts">
        <p className="receipt-card__title">Security alerts are always on</p>
        <p className="group-row__meta">Sign-ins, passkeys, exports and deletion. By email too.</p>
      </Card>
      <p className="auth__fineprint">Alerts never show amounts or merchants.</p>
      <Sheet
        open={optionsCopy !== null}
        onClose={() => setOptions(null)}
        title={optionsCopy?.title ?? "Options"}
      >
        {options && optionsCopy ? (
          <fieldset className="alert-type__when">
            <legend className="sr-only">{`${optionsCopy.title} options`}</legend>
            <p className="auth__hint">{optionsCopy.sub(prefs[options] ?? { enabled: true })}</p>
            {whenFor(options)}
            <Button onClick={() => setOptions(null)}>Done</Button>
          </fieldset>
        ) : null}
      </Sheet>
      <Sheet open={often === "quiet"} onClose={() => setOften(null)} title="Quiet hours">
        <p className="auth__hint">Alerts wait until quiet hours end.</p>
        <div className="suggestion__actions">
          <label className="auth__field">
            <span className="auth__label">From</span>
            <input
              className="auth__input"
              type="time"
              aria-label="Quiet from"
              defaultValue={s.quiet_start}
              onBlur={(e) =>
                e.target.value && void update({ settings: { quiet_start: e.target.value } })
              }
            />
          </label>
          <label className="auth__field">
            <span className="auth__label">Until</span>
            <input
              className="auth__input"
              type="time"
              aria-label="Quiet until"
              defaultValue={s.quiet_end}
              onBlur={(e) =>
                e.target.value && void update({ settings: { quiet_end: e.target.value } })
              }
            />
          </label>
        </div>
        <Button onClick={() => setOften(null)}>Done</Button>
      </Sheet>
      <Sheet open={often === "max"} onClose={() => setOften(null)} title="Most alerts a day">
        <p className="auth__hint">Extras go in one summary.</p>
        <ChipsOrOwn
          name={`${ids}-max`}
          legend="Most alerts a day"
          options={[
            ["1", "1"],
            ["3", "3"],
            ["5", "5"],
            ["0", "No limit"],
          ]}
          value={String(s.daily_max)}
          onPick={(v) => void update({ settings: { daily_max: Number(v) } })}
          own={{
            label: "Your own most alerts a day, 1 to 20",
            placeholder: "Or your own: 1 to 20",
            parse: (t) => {
              const n = parseWholeNumber(t, 1, 20);
              return n === null ? { error: "Pick a number from 1 to 20." } : { value: String(n) };
            },
          }}
        />
        <Button onClick={() => setOften(null)}>Done</Button>
      </Sheet>
      <Sheet open={often === "pause"} onClose={() => setOften(null)} title="Pause all alerts">
        <p className="auth__hint">Security alerts still come.</p>
        <div className="install-actions">
          <Button
            variant="secondary"
            onClick={() => {
              setOften(null);
              void update({ settings: { pause: "day" } });
            }}
          >
            1 day
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setOften(null);
              void update({ settings: { pause: "week" } });
            }}
          >
            1 week
          </Button>
          <label className="auth__field">
            <span className="auth__label">Or until the end of</span>
            <input
              className="auth__input"
              type="date"
              aria-label="Pause until the end of this day"
              min={todayIso()}
              max={addDaysIso(todayIso(), MAX_PAUSE_DAYS - 1)}
              onChange={(e) => {
                if (!e.target.value) return;
                setOften(null);
                void update({ settings: { paused_until: pauseUntil(e.target.value) } });
              }}
            />
          </label>
        </div>
      </Sheet>
      <NotificationPrePrompt
        open={prePrompt}
        onClose={() => setPrePrompt(false)}
        onDone={async (outcome) => {
          // A failure stays in the sheet with what to try; the card keeps the same words.
          if (outcome === "subscribed") setPrePrompt(false);
          setNote(pushOutcomeText(outcome));
          await Promise.all([refresh(), checkHere()]);
        }}
      />
    </>
  );
}
