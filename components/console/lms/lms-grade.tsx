"use client";

import { useState } from "react";
import { ArrowRight, Type } from "lucide-react";
import { Tabs } from "@/components/console/lms/lms-parts";
import { markQuotes, wordCount, type LmsView } from "@/lib/lms-view";

type Grade = Extract<LmsView, { kind: "grade" }>;

const band = (value: number) => value.toFixed(1);

/** The graded paper, after WISPACE's Writing and Speaking result pages. */
export function GradeScreen({
  grade,
  question,
  essay,
}: {
  grade: Grade;
  question: string;
  /** What was sent for grading; empty for a recording. */
  essay: string;
}) {
  const writing = grade.skill === "writing";
  // Opens on the criterion with the most to show in the essay.
  const [active, setActive] = useState(() => {
    const found = grade.criteria.map(
      (item) =>
        item.remarks.filter(
          (remark) => remark.quote && essay.includes(remark.quote)
        ).length
    );
    return Math.max(0, found.indexOf(Math.max(...found)));
  });
  const [picked, setPicked] = useState<string | null>(null);
  const criterion = grade.criteria[active];
  const work = writing ? essay : grade.transcript;

  return (
    <>
      <section className="cx-lms-card cx-lms-score">
        <div className="cx-lms-overall">
          <span>{writing ? "Writing Score" : "Speaking Score"}</span>
          <strong>{band(grade.overall)}</strong>
          <span>Band ước tính</span>
        </div>
        <dl>
          {grade.criteria.map((item) => (
            <div key={item.id}>
              <dt>{item.label}</dt>
              <dd>{band(item.band)}</dd>
              <span aria-hidden="true">
                <i style={{ width: `${(item.band / 9) * 100}%` }} />
              </span>
            </div>
          ))}
        </dl>
      </section>
      {grade.summary && <p className="cx-lms-summary">{grade.summary}</p>}

      <div className="cx-lms-exam">
        <section className="cx-lms-card">
          <h3>Đề bài</h3>
          <p className="cx-lms-quoted">{question}</p>
          <div className="cx-lms-cardh">
            <h3>{writing ? "Bài làm" : "Transcript"}</h3>
            <span>
              <Type aria-hidden="true" size={15} />
              {wordCount(work)} từ
            </span>
          </div>
          <p className="cx-lms-essay">
            {markQuotes(work, criterion.remarks).map((piece, index) => {
              const remark = criterion.remarks.find(
                (item) => item.id === piece.id
              );
              // A span, because a <button> cannot wrap inside a sentence.
              return remark ? (
                <span
                  aria-pressed={picked === remark.id}
                  data-kind={remark.kind}
                  key={index}
                  onClick={() => setPicked(remark.id)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    setPicked(remark.id);
                  }}
                  role="button"
                  tabIndex={0}
                >
                  {piece.text}
                </span>
              ) : (
                piece.text
              );
            })}
          </p>
        </section>

        <section className="cx-lms-card">
          <h3>Nhận xét chi tiết</h3>
          <Tabs
            active={active}
            items={grade.criteria.map((item) => item.label)}
            label="Tiêu chí"
            onSelect={(index) => {
              setActive(index);
              setPicked(null);
            }}
          />
          {criterion.remarks.map((remark) => (
            <article
              className="cx-lms-remark"
              data-kind={remark.kind}
              data-picked={picked === remark.id || undefined}
              key={remark.id}
            >
              <h4>
                {remark.kind === "error" ? remark.name || "Lỗi" : "Gợi ý"}
              </h4>
              <q>{remark.quote}</q>
              <p>{remark.explanation}</p>
              {remark.improved && (
                <p className="cx-lms-better">
                  <ArrowRight aria-hidden="true" size={15} />
                  {remark.improved}
                </p>
              )}
            </article>
          ))}
          <dl className="cx-lms-notes">
            {criterion.strengths.length > 0 && (
              <div data-tone="good">
                <dt>Điểm mạnh</dt>
                {criterion.strengths.map((item) => (
                  <dd key={item}>{item}</dd>
                ))}
              </div>
            )}
            {criterion.improvements.length > 0 && (
              <div data-tone="fix">
                <dt>Cần cải thiện</dt>
                {criterion.improvements.map((item) => (
                  <dd key={item}>{item}</dd>
                ))}
              </div>
            )}
            {criterion.reason && (
              <div>
                <dt>Lý do đạt band {band(criterion.band)}</dt>
                <dd>{criterion.reason}</dd>
              </div>
            )}
          </dl>
        </section>
      </div>

      {grade.priorities.length > 0 && (
        <section className="cx-lms-card">
          <h3>Nên sửa trước</h3>
          <ol className="cx-lms-list">
            {grade.priorities.map((item) => (
              <li key={item.code}>
                <b>{item.name}</b> <code>{item.code}</code>
                <br />
                {item.reason}
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

/** One marked exercise answer. The API scores it out of 10. */
export function AnswerGradeScreen({
  score,
  comment,
  question,
  answer,
}: {
  score: number;
  comment: string;
  question: string;
  answer: string;
}) {
  return (
    <section className="cx-lms-card cx-lms-score">
      <div className="cx-lms-overall">
        <span>Điểm câu này</span>
        <strong>{score}</strong>
        <span>trên 10</span>
      </div>
      <div className="cx-lms-marked">
        <p className="cx-lms-question">{question}</p>
        <p className="cx-lms-quoted">{answer}</p>
        <p>{comment}</p>
      </div>
    </section>
  );
}
