/**
 * Pure validation and presentation for attempt outcomes and stored summaries.
 * Keeps result rules in one place so Session remains a state machine and
 * relay/session payloads cannot render impossible or cross-type scores.
 */
import { isPlainObject } from "./protocol.js";
import type { AttemptScore, AttemptSummary, ExerciseType } from "./types.js";

/** Verified server result or status-only summary for one submitted attempt. */
export type AttemptOutcome =
  | {
      readonly kind: "objective";
      readonly correctCount: number;
      readonly total: number;
      readonly status: string;
    }
  | {
      readonly kind: "writing";
      readonly aggregate: number;
      readonly status: string;
    }
  | {
      readonly kind: "status";
      readonly status: string;
      readonly notGraded?: boolean;
    };

export type AttemptOutcomePresentation =
  | {
      readonly kind: "score";
      readonly percent: number;
      readonly lead: string;
      readonly accent: string;
      readonly trail: string;
      readonly noticeText: string;
    }
  | {
      readonly kind: "status";
      readonly title: string;
      readonly meta: string | null;
      readonly noticeText: string;
    };

export function isWritingType(type: ExerciseType): boolean {
  return type === "short_writing" || type === "long_writing";
}

function isInteger(value: unknown, min = 0): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min;
}

export function isValidObjectiveScore(
  correctCount: unknown,
  total: unknown
): boolean {
  return isInteger(correctCount) && isInteger(total) && correctCount <= total;
}

export function isValidWritingAggregate(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 1 &&
    value <= 10 &&
    Number(value.toFixed(1)) === value
  );
}

function parseScoreObject(
  value: Record<string, unknown>,
  exerciseType?: ExerciseType
): AttemptScore | undefined {
  const keys = Object.keys(value);
  if (
    keys.length === 2 &&
    isValidObjectiveScore(value["correct_count"], value["total"])
  ) {
    if (exerciseType !== undefined && isWritingType(exerciseType)) {
      return undefined;
    }
    return {
      correct_count: value["correct_count"] as number,
      total: value["total"] as number,
    };
  }
  if (keys.length === 1 && isValidWritingAggregate(value["aggregate"])) {
    if (exerciseType !== undefined && !isWritingType(exerciseType)) {
      return undefined;
    }
    return { aggregate: value["aggregate"] };
  }
  return undefined;
}

/** Validates an untrusted attempt result against the active exercise type. */
export function extractAttemptOutcome(
  fields: Record<string, unknown>,
  exerciseType: ExerciseType,
  sessionMode: boolean
): AttemptOutcome {
  const status = typeof fields["status"] === "string" ? fields["status"] : "";
  const verified = status === "verified";
  const writing = isWritingType(exerciseType);
  const nested = fields["score"];

  if (verified) {
    if (isPlainObject(nested)) {
      const parsed = parseScoreObject(nested, exerciseType);
      if (parsed && "aggregate" in parsed && writing) {
        return { kind: "writing", aggregate: parsed.aggregate, status };
      }
      if (parsed && "correct_count" in parsed && !writing) {
        return {
          kind: "objective",
          correctCount: parsed.correct_count,
          total: parsed.total,
          status,
        };
      }
    } else if (nested === undefined) {
      if (
        writing &&
        fields["correct_count"] === undefined &&
        fields["total"] === undefined &&
        isValidWritingAggregate(fields["aggregate"])
      ) {
        return { kind: "writing", aggregate: fields["aggregate"], status };
      }
      if (
        !writing &&
        fields["aggregate"] === undefined &&
        isValidObjectiveScore(fields["correct_count"], fields["total"])
      ) {
        return {
          kind: "objective",
          correctCount: fields["correct_count"] as number,
          total: fields["total"] as number,
          status,
        };
      }
    }
  }

  return {
    kind: "status",
    status,
    ...(sessionMode && writing && nested === null ? { notGraded: true } : {}),
  };
}

/**
 * Sanitizes a stored attempt summary for history display, dropping unknown
 * fields and rejecting impossible or cross-type scores.
 */
export function normalizeStoredAttempt(
  fields: unknown,
  exerciseType?: ExerciseType,
  sessionMode = false
): AttemptSummary | null {
  if (
    !isPlainObject(fields) ||
    typeof fields["attempt_id"] !== "string" ||
    typeof fields["status"] !== "string"
  ) {
    return null;
  }
  const writing = exerciseType === undefined || isWritingType(exerciseType);
  const aggregate =
    writing && isValidWritingAggregate(fields["aggregate"])
      ? fields["aggregate"]
      : null;
  const receivedAt = fields["server_receipt_time"];
  const stored: AttemptSummary = {
    attempt_id: fields["attempt_id"],
    status: fields["status"],
    aggregate,
    ...(typeof receivedAt === "string"
      ? { server_receipt_time: receivedAt }
      : {}),
  };
  if (sessionMode) {
    const score = fields["score"];
    if (score === null) {
      if (writing) {
        stored.score = null;
      }
    } else if (isPlainObject(score)) {
      const parsed = parseScoreObject(score, exerciseType);
      if (parsed) {
        stored.score = parsed;
      }
    }
  }
  return stored;
}

function formatScoreValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** Single source of truth for verified score cards and relay fallback text. */
export function describeAttemptOutcome(
  outcome: AttemptOutcome,
  sessionMode = false
): AttemptOutcomePresentation {
  switch (outcome.kind) {
    case "objective": {
      const noun = outcome.total === 1 ? "question" : "questions";
      const noticeText = sessionMode
        ? `${outcome.correctCount}/${outcome.total} correct`
        : `${outcome.correctCount}/${outcome.total} correct · Status: ${outcome.status}`;
      if (outcome.total <= 0) {
        return {
          kind: "status",
          title: `You answered ${outcome.correctCount}/${outcome.total} ${noun} correctly`,
          meta: outcome.status !== "" ? `Status: ${outcome.status}` : null,
          noticeText,
        };
      }
      return {
        kind: "score",
        percent: Math.round(
          Math.max(
            0,
            Math.min(100, (outcome.correctCount / outcome.total) * 100)
          )
        ),
        lead: "You answered ",
        accent: `${outcome.correctCount}/${outcome.total} ${noun}`,
        trail: " correctly",
        noticeText,
      };
    }
    case "writing":
      return {
        kind: "score",
        percent: Math.max(0, Math.min(100, outcome.aggregate * 10)),
        lead: "Your writing scored ",
        accent: `${formatScoreValue(outcome.aggregate)}/10`,
        trail: "",
        noticeText: sessionMode
          ? `Average score: ${outcome.aggregate}`
          : `Status: ${outcome.status} · Average score: ${outcome.aggregate}`,
      };
    case "status": {
      const title = outcome.notGraded
        ? "Not fully graded yet"
        : "Attempt submitted";
      const meta = outcome.status !== "" ? `Status: ${outcome.status}` : null;
      return {
        kind: "status",
        title,
        meta,
        noticeText: outcome.notGraded
          ? "Not fully graded yet"
          : (meta ?? "Attempt submitted."),
      };
    }
  }
}
