import { PREVIEWS, type Preview } from "./previews";

export function PreviewSelector({
  preview,
  available,
  onSelect,
}: {
  readonly preview: Preview | null;
  readonly available: boolean;
  readonly onSelect: (sample: Preview, trigger: HTMLSelectElement) => void;
}) {
  return (
    <>
      <div className="aihub-fieldset">
        <label className="aihub-fieldset-label" htmlFor="wp-preview">
          Preview exercise type
        </label>
        <select
          id="wp-preview"
          className="aihub-select"
          disabled={!available}
          value={preview?.type ?? ""}
          onChange={({ currentTarget }) => {
            const next = PREVIEWS.find(
              ({ type }) => type === currentTarget.value
            );
            if (next) onSelect(next, currentTarget);
          }}
        >
          {!preview && (
            <option value="" disabled>
              Choose a sample
            </option>
          )}
          {PREVIEWS.map(({ type, label }) => (
            <option key={type} value={type}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {preview && available && (
        <p className="aihub-sublabel writing-practice-intro">
          Local preview · Grade and Submit show a fixed Mock result. Your
          answers stay in this tab and are never saved.
        </p>
      )}
      {!available && <p>Previews require the Sandbox iframe.</p>}
    </>
  );
}
