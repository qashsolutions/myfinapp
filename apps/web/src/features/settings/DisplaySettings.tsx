import "../../moments/moments.css";
import "../entries/entries.css";
import "./settings.css";

import { List, Toggle } from "@stackd/ui";
import { type ModeSetting, useTheme } from "../../app/ThemeProvider.tsx";
import { setAmountsHidden, useAmountsHidden } from "../../lib/hideAmounts.ts";
import { setMomentPref, useMomentPref } from "../../moments/prefs.ts";
import { playSound } from "../../moments/sound.ts";

/** Light, dark, or the device's own setting: one choice, never two switches (R5-5). */
const MODES: Array<{ value: ModeSetting; label: string }> = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "Match my device" },
];

/**
 * Settings → Display: Appearance, Simple layout (docs/spec.md "Settings spec"). Appearance is one
 * choice of Light, Dark or Match my device (R5-5, November 29, 2026: "Dark mode works only when
 * Match system is off" — two switches fought each other). Changes apply instantly and persist.
 */
export function DisplaySettings() {
  const { mode, simpleLayout, setMode, setSimpleLayout } = useTheme();
  const sounds = useMomentPref("sounds");
  const celebrations = useMomentPref("celebrations");
  const hideAmounts = useAmountsHidden();
  return (
    <section aria-labelledby="display-h">
      <h2 className="section-title" id="display-h">
        Display
      </h2>
      <List card>
        <li className="sk-list__item">
          <fieldset className="display-mode">
            <legend className="display-mode__legend">Appearance</legend>
            <div className="segmented segmented--3">
              {MODES.map((m) => (
                <label className="segmented__option" key={m.value}>
                  <input
                    className="segmented__input"
                    type="radio"
                    name="display-mode"
                    checked={mode === m.value}
                    onChange={() => setMode(m.value)}
                  />
                  {m.label}
                </label>
              ))}
            </div>
          </fieldset>
        </li>
        <li className="sk-list__item">
          <Toggle
            label="Simple layout"
            description="Plain lists instead of tiles, and no decorations"
            checked={simpleLayout}
            onChange={setSimpleLayout}
          />
        </li>
        <li className="sk-list__item sound-row">
          <Toggle
            label="Sounds"
            description="A ka-ching for jar deposits and money in"
            checked={sounds}
            onChange={(on) => setMomentPref("sounds", on)}
          />
          {sounds ? (
            <button
              type="button"
              className="sound-preview"
              aria-label="Play the ka-ching"
              onClick={() => playSound("kaching")}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M12 3a6 6 0 0 0-6 6v3.5L4.5 15v1.5h15V15L18 12.5V9a6 6 0 0 0-6-6Zm-2.2 15.5a2.3 2.3 0 0 0 4.4 0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          ) : null}
        </li>
        <li className="sk-list__item">
          <Toggle
            label="Celebrations"
            description="Confetti for deposits and goals. Off when your device asks for less motion"
            checked={celebrations}
            onChange={(on) => setMomentPref("celebrations", on)}
          />
        </li>
        <li className="sk-list__item" id="set-hide-amounts">
          <Toggle
            label="Hide amounts"
            description="Show the app without your numbers. Names still show."
            checked={hideAmounts}
            onChange={setAmountsHidden}
          />
        </li>
      </List>
    </section>
  );
}
