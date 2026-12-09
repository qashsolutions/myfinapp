import { EngineError } from "../../engine/bridge.ts";

/** Plain-language text for the custom-jar rule's error codes (the builder and the check-in). */
export function customMessage(err: unknown): string {
  switch (err instanceof EngineError ? err.code : "") {
    case "invalid_name":
      return "Give it a name, up to 10 characters.";
    case "deadline_in_past":
      return "Pick a date after today.";
    case "invalid_date":
      return "Pick a date.";
    default:
      return "Enter an amount like 1,500.";
  }
}
