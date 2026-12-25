/**
 * Answer building, validation, and key comparison (ADR-0254 decision 11).
 * One table per exercise type keeps the UI controls, validation, and the
 * pinned grading vectors on the same rules.
 */
import { isPlainObject } from "./protocol.js";
import {
  LONG_WRITING_MAX_LENGTH,
  SHORT_WRITING_MAX_LENGTH,
  lettersForCount,
  listOptions,
  recordOptions,
  type AnnotationSpan,
  type AnnotationToken,
  type ExerciseType,
  type Snapshot,
  type SnapshotQuestion,
} from "./types.js";

export type AnswerMap = Record<string, unknown>;
export type Validation = { ok: true } | { ok: false; pointer: string };

export interface ExerciseRules {
  /** Short control label used by the renderer and the review tests. */
  control: "radio" | "checkbox" | "list" | "text" | "spans" | "order" | "area";
  /** The answer limit of an `area` control. */
  maxLength?: number;
  /** True when the question has everything its control needs to render. */
  canRender?(question: SnapshotQuestion): boolean;
  valid(question: SnapshotQuestion, value: unknown): boolean;
}

/** The letters the renderer can actually show for this question. */
function optionLetters(question: SnapshotQuestion): string[] {
  return recordOptions(question).map(([letter]) => letter);
}

function isLetters(value: unknown, allowed: string[]): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === "string" && allowed.includes(item)) &&
    new Set(value).size === value.length
  );
}

function splitsSurrogatePair(text: string, boundary: number): boolean {
  if (boundary <= 0 || boundary >= text.length) {
    return false;
  }
  const before = text.charCodeAt(boundary - 1);
  const after = text.charCodeAt(boundary);
  return (
    before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
  );
}

function validSpans(text: string, value: unknown): value is AnnotationSpan[] {
  if (!Array.isArray(value)) {
    return false;
  }
  const spans: AnnotationSpan[] = [];
  for (const span of value) {
    if (!isPlainObject(span)) {
      return false;
    }
    const keys = Object.keys(span).sort();
    if (keys.length !== 2 || keys[0] !== "end" || keys[1] !== "start") {
      return false;
    }
    const { start, end } = span;
    if (
      typeof start !== "number" ||
      typeof end !== "number" ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      start >= end ||
      end > text.length ||
      splitsSurrogatePair(text, start) ||
      splitsSurrogatePair(text, end)
    ) {
      return false;
    }
    spans.push({ start, end });
  }
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  return spans.every(
    (span, index) => index === 0 || span.start >= spans[index - 1]!.end
  );
}

function hasRecordOptions(question: SnapshotQuestion): boolean {
  return recordOptions(question).length > 0;
}

function hasListOptions(question: SnapshotQuestion): boolean {
  return listOptions(question).length > 0;
}

function openWriting(maxLength: number): ExerciseRules {
  return {
    control: "area",
    maxLength,
    valid: (question, value) =>
      typeof value === "string" && value.length <= maxLength,
  };
}

const RULES: Record<ExerciseType, ExerciseRules> = {
  multiple_choice_single: {
    control: "radio",
    canRender: hasRecordOptions,
    valid: (question, value) =>
      typeof value === "string" && optionLetters(question).includes(value),
  },
  multiple_choice_multiple: {
    control: "checkbox",
    canRender: hasRecordOptions,
    valid: (question, value) =>
      isLetters(value, optionLetters(question)) && value.length >= 1,
  },
  choose_from_list: {
    control: "list",
    canRender: hasListOptions,
    // Same list the renderer shows, so a dropped option cannot be answered.
    valid: (question, value) =>
      typeof value === "string" && listOptions(question).includes(value),
  },
  gap_filling: {
    control: "text",
    // ADR-0254 decision 11 sets no gap_filling limit; the 256 KiB cap guards size.
    valid: (question, value) => typeof value === "string",
  },
  annotation: {
    control: "spans",
    canRender: (question) => typeof question.text_for_annotation === "string",
    valid: (question, value) =>
      validSpans(question.text_for_annotation ?? "", value),
  },
  reorder: {
    control: "order",
    canRender: hasListOptions,
    valid: (question, value) => {
      const expected = lettersForCount(listOptions(question).length);
      return (
        isLetters(value, expected) &&
        value.length === expected.length &&
        expected.every((letter) => value.includes(letter))
      );
    },
  },
  short_writing: openWriting(SHORT_WRITING_MAX_LENGTH),
  long_writing: openWriting(LONG_WRITING_MAX_LENGTH),
};

export function rulesFor(type: ExerciseType): ExerciseRules {
  return RULES[type];
}

export function validateAnswers(
  snapshot: Snapshot,
  answers: AnswerMap
): Validation {
  const rules = rulesFor(snapshot.meta.type);
  const byNumber = new Map(
    snapshot.exercise.map((question) => [question.questions_no, question])
  );
  for (const key of Object.keys(answers)) {
    const pointer = `/answers/${key}`;
    const question = /^[1-9]\d*$/.test(key)
      ? byNumber.get(Number(key))
      : undefined;
    if (!question || !rules.valid(question, answers[key])) {
      return { ok: false, pointer };
    }
  }
  return { ok: true };
}

export function validateAnswer(
  snapshot: Snapshot,
  questionNo: number,
  value: unknown
): Validation {
  return validateAnswers(snapshot, { [String(questionNo)]: value });
}

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

/** True for tokens a learner can highlight; punctuation and spacing are not. */
export function isWordToken(token: AnnotationToken): boolean {
  return /[\p{L}\p{N}]/u.test(token.text);
}

/**
 * Splits annotation text into words and the gaps between them, with UTF-16
 * offsets. Trailing punctuation stays a gap, so "stable." yields the word
 * "stable" and decision 11's trimmed-text comparison can match the key.
 */
export function tokenizeAnnotationText(text: string): AnnotationToken[] {
  const tokens: AnnotationToken[] = [];
  let last = 0;
  for (const match of text.matchAll(WORD)) {
    if (match.index > last) {
      tokens.push({
        text: text.slice(last, match.index),
        start: last,
        end: match.index,
      });
    }
    tokens.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    tokens.push({ text: text.slice(last), start: last, end: text.length });
  }
  return tokens;
}

export function words(tokens: AnnotationToken[]): AnnotationToken[] {
  return tokens.filter(isWordToken);
}

/**
 * One highlight per learner gesture: clicking word `from` then word `to`
 * selects that range, including the whitespace between them. Decision 11
 * compares selected texts as a multiset, so ranges are never merged: two
 * adjacent single-word errors stay separable, and a phrase stays one span.
 */
export function spanForWordRange(
  tokens: AnnotationToken[],
  fromWord: number,
  toWord: number
): AnnotationSpan | null {
  const all = words(tokens);
  const first = all[Math.min(fromWord, toWord)];
  const last = all[Math.max(fromWord, toWord)];
  return first && last ? { start: first.start, end: last.end } : null;
}

export function coveredWords(
  tokens: AnnotationToken[],
  spans: AnnotationSpan[]
): Set<number> {
  const covered = new Set<number>();
  words(tokens).forEach((token, index) => {
    if (
      spans.some((span) => span.start <= token.start && token.end <= span.end)
    ) {
      covered.add(index);
    }
  });
  return covered;
}
