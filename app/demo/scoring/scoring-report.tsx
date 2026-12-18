import { useMemo, useState } from "react";
import { CircleCheck, Lightbulb } from "lucide-react";

import type { WritingReport } from "@/data/scoring-response";

import { toneFor } from "./scoring-client";

const CRITERION_LABELS: Record<string, string> = {
  task_achievement: "Hoàn thành yêu cầu đề bài",
  task_response: "Trả lời đúng yêu cầu",
  coherence_cohesion: "Mạch lạc và liên kết",
  lexical_resource: "Từ vựng",
  grammatical_range_accuracy: "Ngữ pháp",
};

export function criterionLabel(criterionId: string, fallback: string) {
  return CRITERION_LABELS[criterionId] ?? fallback;
}

/**
 * How many places `text` could match `quote`. Overlapping matches count: "aa"
 * occurs twice in "aaa", so neither occurrence is certain.
 */
function occurrences(text: string, quote: string) {
  if (!quote) return 0;
  let count = 0;
  for (
    let at = text.indexOf(quote);
    at !== -1;
    at = text.indexOf(quote, at + 1)
  ) {
    count++;
  }
  return count;
}

export function GradeReport({
  result,
  essay,
  task,
  mode,
}: {
  result: WritingReport;
  essay: string;
  task: 1 | 2;
  mode: "mock" | "live";
}) {
  const { data } = result;
  const [selected, setSelected] = useState<number | null>(null);

  /**
   * Each annotation's quote becomes a chip in the essay only where the text
   * supports one location. A quote that repeats has no certain occurrence, and
   * one the essay does not contain has none at all; both stay in the list.
   */
  const anchored = useMemo(
    () =>
      data.annotations
        .map((annotation, order) => ({
          annotation,
          order,
          index:
            occurrences(essay, annotation.quote) === 1
              ? essay.indexOf(annotation.quote)
              : -1,
        }))
        .filter((item) => item.index >= 0)
        .sort((a, b) => a.index - b.index),
    [data.annotations, essay]
  );

  const segments = useMemo(() => {
    const parts: Array<
      | { kind: "text"; value: string }
      | { kind: "quote"; order: number; value: string }
    > = [];
    let cursor = 0;
    for (const item of anchored) {
      if (item.index < cursor) continue;
      if (item.index > cursor) {
        parts.push({ kind: "text", value: essay.slice(cursor, item.index) });
      }
      parts.push({
        kind: "quote",
        order: item.order,
        value: item.annotation.quote,
      });
      cursor = item.index + item.annotation.quote.length;
    }
    if (cursor < essay.length) {
      parts.push({ kind: "text", value: essay.slice(cursor) });
    }
    return parts;
  }, [anchored, essay]);

  const inlineCount = segments.filter(
    (segment) => segment.kind === "quote"
  ).length;

  return (
    <div className="feedback-dashboard" data-testid="scoring-report">
      <div className="feedback-header">
        <div>
          <h3>Báo cáo chấm bài Task {task}</h3>
          <p>
            {mode === "mock"
              ? "Điểm và nhận xét mẫu có sẵn."
              : `Mã kết quả: ${result.meta.request_id}`}
          </p>
        </div>
        <span className="score-badge">Điểm tổng thể: {data.overall_band}</span>
      </div>

      <div className="feedback-grid">
        {data.criteria.map((criterion) => (
          <div
            className={`score-card criterion-card tone-${toneFor(criterion.id)}`}
            key={criterion.id}
          >
            <div className="score-label">
              <span>{criterionLabel(criterion.id, "Tiêu chí chấm")}</span>
            </div>
            <div className="score-value">
              {criterion.band} <em>/ 9.0</em>
            </div>
          </div>
        ))}
      </div>

      <div className="transcript-section">
        <div className="section-kicker">
          BÀI LÀM &amp; NHẬN XÉT TỪNG CHỖ
          {/* "0 chỗ được trích" reads as a broken count rather than a verdict,
              so an unquoted essay says so outright. */}
          <span>
            {data.annotations.length === 0
              ? "Không có chỗ nào bị trích ra"
              : `${data.annotations.length} nhận xét · ${inlineCount} chỗ đánh dấu trong bài`}
          </span>
        </div>
        <div className="scoring-essay" data-testid="scoring-essay">
          {segments.map((segment, index) =>
            segment.kind === "text" ? (
              <span key={"t" + index}>{segment.value}</span>
            ) : (
              <button
                aria-controls={
                  selected === segment.order
                    ? "scoring-annotation-detail"
                    : undefined
                }
                aria-pressed={selected === segment.order}
                className={`word-chip criterion-chip tone-${toneFor(
                  data.annotations[segment.order].criterion
                )}`}
                data-testid={`annotation-chip-${segment.order}`}
                key={"q" + index}
                onClick={() =>
                  setSelected(selected === segment.order ? null : segment.order)
                }
                type="button"
              >
                {segment.value}
              </button>
            )
          )}
        </div>

        {selected !== null && data.annotations[selected] && (
          <div
            className={`scoring-annotation tone-${toneFor(
              data.annotations[selected].criterion
            )}`}
            data-testid="scoring-annotation-detail"
            id="scoring-annotation-detail"
          >
            <div className="scoring-annotation-head">
              <strong>
                {criterionLabel(
                  data.annotations[selected].criterion,
                  "Nhận xét"
                )}
              </strong>
            </div>
            <blockquote>{data.annotations[selected].quote}</blockquote>
            <p>{data.annotations[selected].explanation}</p>
          </div>
        )}

        {data.annotations.length > 0 && (
          <ul
            aria-label="Tất cả nhận xét trong bài"
            className="scoring-annotation-list"
          >
            {data.annotations.map((annotation, order) => (
              <li key={order}>
                <details
                  className={`scoring-annotation tone-${toneFor(annotation.criterion)}`}
                  data-testid={`annotation-item-${order}`}
                >
                  <summary>
                    <strong>
                      {criterionLabel(annotation.criterion, "Nhận xét")}
                    </strong>{" "}
                    <span className="scoring-annotation-quote">
                      {annotation.quote}
                    </span>
                  </summary>
                  <p>{annotation.explanation}</p>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rubric-grid scoring-criteria">
        {data.criteria.map((criterion) => (
          <div
            className={`rubric-card criterion-card tone-${toneFor(criterion.id)}`}
            key={criterion.id}
          >
            <div className="section-kicker">
              {criterionLabel(criterion.id, "Tiêu chí chấm")} · Điểm{" "}
              {criterion.band}
            </div>
            <p>{criterion.band_reason}</p>
            <div className="scoring-criterion-lists">
              <div>
                <span className="section-kicker">Điểm mạnh</span>
                <ul>
                  {criterion.strengths.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <div>
                <span className="section-kicker">Cần cải thiện</span>
                <ul>
                  {criterion.improvements.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="rubric-grid">
        <div className="rubric-card">
          <div className="section-kicker">
            <Lightbulb size={11} /> Gợi ý
          </div>
          <ul className="scoring-plain-list">
            {data.suggestions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <div className="rubric-card">
          <div className="section-kicker">
            <CircleCheck size={11} /> Bước tiếp theo
          </div>
          <ul className="scoring-plain-list">
            {data.next_steps.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
