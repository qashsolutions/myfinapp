import { NAME_MAX } from "../splits/yourName.ts";

/** "Your name" before inviting or joining, when the account has none (round 6). */
export function YourNameField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <>
      <label className="auth__field">
        <span className="auth__label">Your name, as your partner sees it</span>
        <input
          id="household-your-name"
          className="auth__input"
          value={value}
          maxLength={NAME_MAX}
          autoComplete="name"
          aria-invalid={error ? true : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      {error ? (
        <p className="auth__error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
