/**
 * Attempt answer shapes, validation, and objective scoring.
 * Implements ADR-0254 decision 11 (answer shapes) and decision 12
 * (verified objective result), as pinned by the shared grading vectors.
 *
 * Keys in the snapshot (`correct`) are used here only for the local scoring
 * display exercised by the pinned vectors. The bundle UI does not present
 * per-question local correctness; the parent returns the verified result.
 */

export const EXERCISE_TYPES = [
  "multiple_choice_single",
  "multiple_choice_multiple",
  "choose_from_list",
  "gap_filling",
  "annotation",
  "reorder",
  "short_writing",
] as const;

export type ExerciseType = (typeof EXERCISE_TYPES)[number];

export interface SnapshotQuestion {
  questions_no: number;
  question_text: string;
  question_image?: string | null;
  hint?: string | null;
  explanation?: string | null;
  options?: Record<string, string> | string[] | null;
  text_for_annotation?: string;
  correct?: unknown;
  [field: string]: unknown;
}

export interface SnapshotMeta {
  type: string;
  instruction?: string | null;
  exercise_id?: string;
  [field: string]: unknown;
}

export interface Snapshot {
  meta: SnapshotMeta;
  exercise: SnapshotQuestion[];
}

export type AnswerMap = Record<string, unknown>;
export type Validation = { ok: true } | { ok: false; pointer: string };
export type QuestionStatus = "correct" | "incorrect" | "unanswered";
export type ScoreResult =
  | {
      ok: true;
      correct_count: number;
      total: number;
      questions: Record<string, QuestionStatus>;
    }
  | { ok: false; pointer: string };

export interface AnnotationSpan {
  start: number;
  end: number;
}

export interface AnnotationToken {
  text: string;
  start: number;
  end: number;
}

const SHORT_WRITING_MAX_LENGTH = 1500;

export function letterForIndex(index: number): string {
  return String.fromCharCode(65 + index);
}

export function lettersForCount(count: number): string[] {
  return Array.from({ length: count }, (_, index) => letterForIndex(index));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function optionLetters(question: SnapshotQuestion): string[] {
  const options = question.options;
  if (isRecord(options)) {
    return Object.keys(options).sort();
  }
  if (Array.isArray(options)) {
    return lettersForCount(options.length);
  }
  return ["A", "B", "C", "D"];
}

function splitsSurrogatePair(text: string, boundary: number): boolean {
  if (boundary <= 0 || boundary >= text.length) {
    return false;
  }
  const before = text.charCodeAt(boundary - 1);
  const after = text.charCodeAt(boundary);
  const high = before >= 0xd800 && before <= 0xdbff;
  const low = after >= 0xdc00 && after <= 0xdfff;
  return high && low;
}

function isValidAnnotationAnswer(text: string, value: unknown): boolean {
  if (!Array.isArray(value)) {
    return false;
  }
  const spans: AnnotationSpan[] = [];
  for (const span of value) {
    if (!isRecord(span)) {
      return false;
    }
    const keys = Object.keys(span).sort();
    if (keys.length !== 2 || keys[0] !== "end" || keys[1] !== "start") {
      return false;
    }
    const { start, end } = span;
    if (typeof start !== "number" || typeof end !== "number") {
      return false;
    }
    if (!Number.isInteger(start) || !Number.isInteger(end)) {
      return false;
    }
    if (start < 0 || start >= end || end > text.length) {
      return false;
    }
    if (splitsSurrogatePair(text, start) || splitsSurrogatePair(text, end)) {
      return false;
    }
    spans.push({ start, end });
  }
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index]!.start < sorted[index - 1]!.end) {
      return false;
    }
  }
  return true;
}

function isValidQuestionAnswer(
  type: string,
  question: SnapshotQuestion,
  value: unknown
): boolean {
  switch (type) {
    case "multiple_choice_single":
      return (
        typeof value === "string" &&
        /^[A-D]$/.test(value) &&
        optionLetters(question).includes(value)
      );
    case "multiple_choice_multiple":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= 4 &&
        value.every(
          (item) =>
            typeof item === "string" &&
            /^[A-D]$/.test(item) &&
            optionLetters(question).includes(item)
        ) &&
        new Set(value).size === value.length
      );
    case "choose_from_list":
      return (
        typeof value === "string" &&
        isStringArray(question.options) &&
        question.options.includes(value)
      );
    case "gap_filling":
      return typeof value === "string";
    case "annotation":
      return isValidAnnotationAnswer(question.text_for_annotation ?? "", value);
    case "reorder": {
      if (!isStringArray(question.options) || !Array.isArray(value)) {
        return false;
      }
      const expected = lettersForCount(question.options.length);
      return (
        value.length === expected.length &&
        value.every((item) => typeof item === "string") &&
        [...value].sort().join(",") === [...expected].sort().join(",")
      );
    }
    case "short_writing":
      return (
        typeof value === "string" && value.length <= SHORT_WRITING_MAX_LENGTH
      );
    default:
      return false;
  }
}

export function validateAnswers(
  snapshot: Snapshot,
  answers: AnswerMap
): Validation {
  const byNumber = new Map(
    snapshot.exercise.map((question) => [question.questions_no, question])
  );
  for (const key of Object.keys(answers)) {
    const pointer = `/answers/${key}`;
    if (!/^[1-9]\d*$/.test(key)) {
      return { ok: false, pointer };
    }
    const question = byNumber.get(Number(key));
    if (
      !question ||
      !isValidQuestionAnswer(snapshot.meta.type, question, answers[key])
    ) {
      return { ok: false, pointer };
    }
  }
  return { ok: true };
}

/** Gap normalization: NFC, trim, collapse internal whitespace, lowercase. */
export function normalizeGapAnswer(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

function isCorrectAnswer(
  type: string,
  question: SnapshotQuestion,
  value: unknown
): boolean {
  const key = question.correct;
  switch (type) {
    case "multiple_choice_single":
    case "choose_from_list":
      return value === key;
    case "multiple_choice_multiple": {
      if (!Array.isArray(value) || !isStringArray(key)) {
        return false;
      }
      return (
        value.length === key.length &&
        [...value].sort().join(",") === [...key].sort().join(",")
      );
    }
    case "gap_filling": {
      if (typeof value !== "string") {
        return false;
      }
      const alternatives = isStringArray(key)
        ? key
        : typeof key === "string"
          ? [key]
          : [];
      const normalized = normalizeGapAnswer(value);
      return alternatives.some(
        (alternative) => normalizeGapAnswer(alternative) === normalized
      );
    }
    case "annotation": {
      if (!Array.isArray(value) || !isStringArray(key)) {
        return false;
      }
      const text = question.text_for_annotation ?? "";
      const selected = value.map((span) => {
        if (
          !isRecord(span) ||
          typeof span["start"] !== "number" ||
          typeof span["end"] !== "number"
        ) {
          return "";
        }
        return text.slice(span["start"], span["end"]).trim();
      });
      return (
        [...selected].sort().join("\u0000") === [...key].sort().join("\u0000")
      );
    }
    case "reorder":
      return Array.isArray(value) && value.join("-") === key;
    default:
      return false;
  }
}

export function scoreObjective(
  snapshot: Snapshot,
  answers: AnswerMap
): ScoreResult {
  const validation = validateAnswers(snapshot, answers);
  if (!validation.ok) {
    return validation;
  }
  const questions: Record<string, QuestionStatus> = {};
  let correctCount = 0;
  for (const question of snapshot.exercise) {
    const key = String(question.questions_no);
    if (!(key in answers)) {
      questions[key] = "unanswered";
    } else if (isCorrectAnswer(snapshot.meta.type, question, answers[key])) {
      questions[key] = "correct";
      correctCount += 1;
    } else {
      questions[key] = "incorrect";
    }
  }
  return {
    ok: true,
    correct_count: correctCount,
    total: snapshot.exercise.length,
    questions,
  };
}

/**
 * Short-writing aggregate over per-question grades (ADR-0254 decision 17):
 * verified only when every question has a numeric score; the mean is
 * rounded half-up to one decimal. Missing/failed grades leave no aggregate.
 */
export function aggregateShortWriting(
  questions: Record<string, number | string>
): {
  status: "verified" | "unverified";
  aggregate: number | null;
  reasons: Record<string, string>;
} {
  const reasons: Record<string, string> = {};
  const scores: number[] = [];
  for (const [key, value] of Object.entries(questions)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      scores.push(value);
    } else {
      reasons[key] = String(value);
    }
  }
  if (Object.keys(reasons).length > 0 || scores.length === 0) {
    return { status: "unverified", aggregate: null, reasons };
  }
  const mean = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  const aggregate = Math.floor(mean * 10 + 0.5) / 10;
  return { status: "verified", aggregate, reasons };
}

/** Splits annotation text into whitespace/word tokens with UTF-16 offsets. */
export function tokenizeAnnotationText(text: string): AnnotationToken[] {
  const tokens: AnnotationToken[] = [];
  for (const match of text.matchAll(/\s+|\S+/g)) {
    const start = match.index;
    tokens.push({ text: match[0], start, end: start + match[0].length });
  }
  return tokens;
}

/**
 * Builds UTF-16 spans from selected word indices (word tokens only, in
 * document order). Contiguous selected words merge into one span that
 * includes the whitespace between them.
 */
export function spansFromSelectedWords(
  tokens: AnnotationToken[],
  selectedWordIndices: ReadonlySet<number>
): AnnotationSpan[] {
  const spans: AnnotationSpan[] = [];
  let wordIndex = -1;
  let current: AnnotationSpan | null = null;
  for (const token of tokens) {
    if (token.text.trim() === "") {
      continue;
    }
    wordIndex += 1;
    if (selectedWordIndices.has(wordIndex)) {
      if (current === null) {
        current = { start: token.start, end: token.end };
      } else {
        current.end = token.end;
      }
    } else if (current !== null) {
      spans.push(current);
      current = null;
    }
  }
  if (current !== null) {
    spans.push(current);
  }
  return spans;
}
