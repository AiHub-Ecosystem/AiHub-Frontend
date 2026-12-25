"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, CircleCheck, CircleX } from "lucide-react";
import { ChartImage } from "@/components/console/lms/lms-parts";
import {
  annotationWords,
  isAnswerRight,
  wordCount,
  type Exercise,
  type ExerciseQuestion,
} from "@/lib/lms-view";

/** What one question asks the learner to do, by exercise type. */
function AnswerField({
  type,
  question,
  given,
  checked,
  onGiven,
}: {
  type: Exercise["type"];
  question: ExerciseQuestion;
  given: string[];
  checked: boolean;
  onGiven: (value: string[]) => void;
}) {
  switch (type) {
    case "multiple_choice_single":
    case "multiple_choice_multiple": {
      const many = type === "multiple_choice_multiple";
      return question.options.map((option) => (
        <label
          className="cx-lms-opt"
          data-right={
            (checked && question.answers.includes(option.key)) || undefined
          }
          key={option.key}
        >
          <input
            checked={given.includes(option.key)}
            disabled={checked}
            name={`exercise-${question.id}`}
            onChange={(event) =>
              onGiven(
                !many
                  ? [option.key]
                  : event.target.checked
                    ? [...given, option.key]
                    : given.filter((key) => key !== option.key)
              )
            }
            type={many ? "checkbox" : "radio"}
          />
          <b>{option.key}</b>
          {option.text}
        </label>
      ));
    }
    case "choose_from_list":
      return (
        <div className="cx-lms-words">
          {question.options.map((option) => (
            <button
              aria-pressed={given[0] === option.key}
              disabled={checked}
              key={option.key}
              onClick={() => onGiven([option.key])}
              type="button"
            >
              {option.text}
            </button>
          ))}
        </div>
      );
    case "gap_filling":
      return (
        <input
          aria-label={`Điền chỗ trống câu ${question.id}`}
          className="cx-lms-input"
          disabled={checked}
          onChange={(event) => onGiven([event.target.value])}
          placeholder="Điền vào chỗ trống"
          value={given[0] ?? ""}
        />
      );
    case "annotation":
      return (
        <p className="cx-lms-annotate">
          {annotationWords(question).map((word, index) => {
            const key = String(index);
            return (
              <button
                aria-pressed={given.includes(key)}
                data-right={(checked && word.wrong) || undefined}
                disabled={checked}
                key={key}
                onClick={() =>
                  onGiven(
                    given.includes(key)
                      ? given.filter((item) => item !== key)
                      : [...given, key]
                  )
                }
                type="button"
              >
                {word.text}
              </button>
            );
          })}
        </p>
      );
    case "reorder": {
      const move = (from: number, to: number) => {
        const next = [...given];
        [next[from], next[to]] = [next[to], next[from]];
        onGiven(next);
      };
      return (
        <ol className="cx-lms-order">
          {given.map((key, index) => {
            const option = question.options.find((item) => item.key === key);
            return (
              <li key={key}>
                <span>
                  <b>{key}</b> {option?.text}
                </span>
                <button
                  aria-label={`Đưa câu ${key} lên`}
                  disabled={checked || index === 0}
                  onClick={() => move(index, index - 1)}
                  type="button"
                >
                  <ArrowUp aria-hidden="true" size={16} />
                </button>
                <button
                  aria-label={`Đưa câu ${key} xuống`}
                  disabled={checked || index === given.length - 1}
                  onClick={() => move(index, index + 1)}
                  type="button"
                >
                  <ArrowDown aria-hidden="true" size={16} />
                </button>
              </li>
            );
          })}
        </ol>
      );
    }
    default:
      return (
        <>
          {question.hints.length > 0 && (
            <p className="cx-lms-hints">
              Gợi ý:{" "}
              {question.hints.map((hint) => (
                <span className="cx-lms-chip" key={hint}>
                  {hint}
                </span>
              ))}
            </p>
          )}
          <textarea
            aria-label={`Trả lời câu ${question.id}`}
            onChange={(event) => onGiven([event.target.value])}
            placeholder="Viết câu trả lời của bạn."
            rows={type === "long_writing" ? 7 : 3}
            value={given[0] ?? ""}
          />
          <p className="cx-lms-help">{wordCount(given[0] ?? "")} từ</p>
        </>
      );
  }
}

/** The key as the learner reads it. */
function rightAnswer(type: Exercise["type"], question: ExerciseQuestion) {
  if (type === "reorder") return question.answers.join(" → ");
  return question.answers.join(type === "gap_filling" ? " / " : ", ");
}

/**
 * A generated exercise the reader can do. Types with a key are checked here,
 * from the key in the response; written ones go to the grading endpoint.
 */
export function ExerciseScreen({
  exercise,
  onGrade,
}: {
  exercise: Exercise;
  onGrade: (question: ExerciseQuestion, answer: string) => void;
}) {
  const { type, questions } = exercise;
  const written = type === "short_writing" || type === "long_writing";
  const start = () =>
    questions.map((question) =>
      type === "reorder" ? question.options.map((option) => option.key) : []
    );
  const [answers, setAnswers] = useState<string[][]>(start);
  const [checked, setChecked] = useState(false);
  const right = questions.map((question, index) =>
    isAnswerRight(type, question, answers[index])
  );
  const score = right.filter(Boolean).length;

  return (
    <>
      <section className="cx-lms-card">
        <p className="cx-lms-chips">
          <span className="cx-lms-chip">{exercise.typeLabel}</span>
          <span className="cx-lms-chip">{exercise.errorCode}</span>
          <span className="cx-lms-chip">{exercise.topic}</span>
        </p>
        <p className="cx-lms-prompt">{exercise.instruction}</p>
      </section>

      {questions.map((question, index) => (
        <fieldset className="cx-lms-card cx-lms-q" key={index}>
          <legend>
            <b>Câu {question.id}</b> {question.text}
          </legend>
          <ChartImage url={question.imageUrl} />
          <AnswerField
            checked={checked}
            given={answers[index]}
            onGiven={(value) =>
              setAnswers((current) =>
                current.map((item, at) => (at === index ? value : item))
              )
            }
            question={question}
            type={type}
          />
          {written ? (
            <button
              className="cx-lms-cta"
              disabled={!answers[index][0]?.trim()}
              onClick={() => onGrade(question, answers[index][0])}
              type="button"
            >
              Chuyển sang chấm câu này
            </button>
          ) : (
            checked && (
              <div className="cx-lms-check" data-right={right[index]}>
                <p>
                  {right[index] ? (
                    <CircleCheck aria-hidden="true" size={16} />
                  ) : (
                    <CircleX aria-hidden="true" size={16} />
                  )}
                  {right[index]
                    ? "Chính xác"
                    : `Chưa đúng. Đáp án: ${rightAnswer(type, question)}`}
                </p>
                <p>{question.explanation}</p>
              </div>
            )
          )}
        </fieldset>
      ))}

      {!written && (
        <div className="cx-lms-foot">
          <p role="status">
            {checked && `Đúng ${score}/${questions.length} câu`}
          </p>
          <button
            className="cx-lms-cta"
            onClick={() => {
              if (checked) setAnswers(start());
              setChecked(!checked);
            }}
            type="button"
          >
            {checked ? "Làm lại" : "Kiểm tra đáp án"}
          </button>
        </div>
      )}
    </>
  );
}
