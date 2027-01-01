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
          Dạng bài mẫu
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
              Chọn bài mẫu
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
          Với bài mẫu, nút “Grade answer” (chấm điểm) và “Submit attempt” (nộp
          bài) chỉ hiện kết quả minh họa cố định. Câu trả lời chỉ nằm trong tab
          này và không được lưu.
        </p>
      )}
      {!available && (
        <p>Bài mẫu cần iframe Sandbox, hiện chưa được cấu hình.</p>
      )}
    </>
  );
}
