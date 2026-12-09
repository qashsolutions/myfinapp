/**
 * Switch to Qash (owner decision, December 8, 2026; docs/spec.md "Switch to Qash"): the apps whose
 * exports we read, and how to get each one. None of these apps publishes its export's columns, so
 * the file is read by its header names and the person always checks the columns before anything
 * is saved. A small descriptor so other screens (Me → Connections) can list the same apps.
 */

export type SwitchSourceId = "ynab" | "monarch" | "mint";

export interface SwitchSource {
  id: SwitchSourceId;
  name: string;
  /** Two or three short steps to get the export file. */
  steps: readonly string[];
}

export const SWITCH_PATH = "/import/switch";

export const SWITCH_SOURCES: readonly SwitchSource[] = [
  {
    id: "ynab",
    name: "YNAB",
    steps: [
      "Use YNAB on the web, not your phone.",
      "Open your plan's menu. Choose Export plan.",
      "Unzip the file. Pick the one named Register.",
    ],
  },
  {
    id: "monarch",
    name: "Monarch",
    steps: [
      "Open Monarch on the web.",
      "Go to Settings, then Data.",
      "Choose Download transactions. Pick that CSV.",
    ],
  },
  {
    id: "mint",
    name: "Mint",
    steps: ["Mint closed in 2024.", "Pick the CSV you saved before then."],
  },
];

export function sourceOf(id: SwitchSourceId): SwitchSource {
  return SWITCH_SOURCES.find((s) => s.id === id) as SwitchSource;
}
