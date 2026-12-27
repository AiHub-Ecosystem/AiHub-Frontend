import { isPlainObject } from "./protocol.js";

export const EXERCISE_TYPES = [
  "multiple_choice_single",
  "multiple_choice_multiple",
  "choose_from_list",
  "gap_filling",
  "annotation",
  "reorder",
  "short_writing",
  "long_writing",
] as const;

export type ExerciseType = (typeof EXERCISE_TYPES)[number];

export interface SnapshotQuestion {
  questions_no: number;
  question_text: string;
  question_image?: string | null;
  /** Session mode (#2597): true when the question has a stored image. */
  has_image?: boolean;
  /** aihub-be short_writing/`GradeFields` send a string list; keep strings too. */
  hint?: string | string[] | null;
  explanation?: string | null;
  options?: Record<string, string> | string[] | null;
  text_for_annotation?: string;
  correct?: unknown;
  [field: string]: unknown;
}

export interface SnapshotMeta {
  type: ExerciseType;
  instruction?: string | null;
  exercise_id?: string;
  [field: string]: unknown;
}

export interface Snapshot {
  meta: SnapshotMeta;
  exercise: SnapshotQuestion[];
}

export type AttemptScore =
  { correct_count: number; total: number } | { aggregate: number };

/** One stored attempt, as the standalone init and a submit result carry it. */
export interface AttemptSummary {
  attempt_id: string;
  status: string;
  aggregate?: number | null;
  server_receipt_time?: string;
  /** Session-mode attempts: when the attempt was completed, or null. */
  completed_at?: string | null;
  /** ADR-0283 decision 10: objective counts, writing aggregate, or null when ungraded. */
  score?: AttemptScore | null;
}

/** ADR-0254 decision 11: AIHUB's own limit, because Writing sets none. */
export const SHORT_WRITING_MAX_LENGTH = 1500;
export const LONG_WRITING_MAX_LENGTH = 4000;

export interface AnnotationSpan {
  start: number;
  end: number;
}

export interface AnnotationToken {
  text: string;
  start: number;
  end: number;
}

export function letterForIndex(index: number): string {
  return String.fromCharCode(65 + index);
}

export function lettersForCount(count: number): string[] {
  return Array.from({ length: count }, (_, index) => letterForIndex(index));
}

export function recordOptions(
  question: SnapshotQuestion
): Array<[string, string]> {
  const options = question.options;
  if (!isPlainObject(options)) {
    return [];
  }
  return Object.keys(options)
    .sort()
    .flatMap((letter) => {
      const text = options[letter];
      return typeof text === "string"
        ? [[letter, text] as [string, string]]
        : [];
    });
}

export function listOptions(question: SnapshotQuestion): string[] {
  const options = question.options;
  return Array.isArray(options)
    ? options.filter((item) => typeof item === "string")
    : [];
}
