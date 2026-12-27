/**
 * Session mode (ADR-0283): the iframe calls AIHUB directly with the token
 * from the URL fragment. Validation lives here so the transport and Session
 * never trust a raw body; answers and rendering stay in the modules that
 * already own them.
 */
import { questionsCanRender } from "./snapshot.js";
import { isPlainObject } from "./protocol.js";
import {
  EXERCISE_TYPES,
  type AttemptScore,
  type AttemptSummary,
  type ExerciseType,
  type Snapshot,
  type SnapshotQuestion,
} from "./types.js";

/** Chart content types AIHUB accepts for Writing uploads. */
export const ALLOWED_IMAGE_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedImageContentType =
  (typeof ALLOWED_IMAGE_CONTENT_TYPES)[number];

/** Matches WRITING_CHART_MAX_BYTES in aihub-be chart-upload policy (10 MiB). */
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export interface EmbedSessionOptions {
  /** `true` when the URL carries `mode=session`. */
  readonly sessionMode: boolean;
  readonly parentOrigin: string | null;
  /** The fragment token, for the Authorization header only. */
  readonly token: string | null;
}

/**
 * Reads the contract URL; a missing token is null so Session can refuse.
 * `e` names the embed configuration on the AIHUB side, so the bundle does not
 * read it.
 */
export function readEmbedOptions(
  search: string,
  hash: string
): EmbedSessionOptions {
  const query = new URLSearchParams(search);
  const parent = query.get("parent");
  let parentOrigin: string | null = null;
  if (parent) {
    try {
      parentOrigin = new URL(parent).origin === parent ? parent : null;
    } catch {
      parentOrigin = null;
    }
  }
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  return {
    sessionMode: query.get("mode") === "session",
    parentOrigin,
    token: token && token !== "" ? token : null,
  };
}

function isInteger(value: unknown, min = 0): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min;
}

function isWritingType(type: ExerciseType): boolean {
  return type === "short_writing" || type === "long_writing";
}

function isOneDecimalAggregate(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 1 &&
    value <= 10 &&
    Number(value.toFixed(1)) === value
  );
}

function parseAttemptScore(
  value: unknown,
  exerciseType?: ExerciseType
): { ok: true; score: AttemptScore | null } | { ok: false } {
  if (value === null) {
    if (exerciseType !== undefined && !isWritingType(exerciseType)) {
      return { ok: false };
    }
    return { ok: true, score: null };
  }
  if (!isPlainObject(value)) {
    return { ok: false };
  }
  const keys = Object.keys(value);
  if (
    keys.length === 2 &&
    isInteger(value["correct_count"]) &&
    isInteger(value["total"])
  ) {
    if (exerciseType !== undefined && isWritingType(exerciseType)) {
      return { ok: false };
    }
    return {
      ok: true,
      score: {
        correct_count: value["correct_count"],
        total: value["total"],
      },
    };
  }
  if (keys.length === 1 && isOneDecimalAggregate(value["aggregate"])) {
    if (exerciseType !== undefined && !isWritingType(exerciseType)) {
      return { ok: false };
    }
    return {
      ok: true,
      score: { aggregate: value["aggregate"] },
    };
  }
  return { ok: false };
}

/** One attempt summary: `completed_at` is a date string or null. */
export function parseAttemptSummary(
  value: unknown,
  exerciseType?: ExerciseType
): AttemptSummary | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const id = value["attempt_id"];
  const status = value["status"];
  const parsedScore = parseAttemptScore(value["score"], exerciseType);
  if (
    typeof id !== "string" ||
    id === "" ||
    (status !== "verified" && status !== "unverified") ||
    !parsedScore.ok
  ) {
    return null;
  }
  const completedAt = value["completed_at"];
  const receivedAt = value["server_receipt_time"];
  if (
    !(completedAt === null || typeof completedAt === "string") ||
    typeof receivedAt !== "string"
  ) {
    return null;
  }
  return {
    attempt_id: id,
    status,
    completed_at: completedAt,
    server_receipt_time: receivedAt,
    score: parsedScore.score,
  };
}

/** A submit result is an attempt plus the exercise it belongs to. */
export function parseAttemptResult(
  value: unknown,
  exerciseType?: ExerciseType
): (AttemptSummary & { exercise_id: string }) | null {
  const attempt = parseAttemptSummary(value, exerciseType);
  if (!attempt || !isPlainObject(value)) {
    return null;
  }
  const exerciseId = value["exercise_id"];
  if (typeof exerciseId !== "string" || exerciseId === "") {
    return null;
  }
  return { ...attempt, exercise_id: exerciseId };
}

export interface GradeResult {
  readonly grade_id: string;
  readonly exercise_id: string;
  readonly question_no: number;
  readonly score: number;
  readonly feedback: string;
  readonly created_at: string;
}

/** Validates `POST ./session/grades` `data` before use. */
export function parseGradeResult(
  value: unknown,
  expectedQuestionNo?: number
): GradeResult | null {
  if (!isPlainObject(value) || Object.keys(value).length !== 6) {
    return null;
  }
  const gradeId = value["grade_id"];
  const exerciseId = value["exercise_id"];
  const questionNo = value["question_no"];
  const score = value["score"];
  const feedback = value["feedback"];
  const createdAt = value["created_at"];
  if (
    typeof gradeId !== "string" ||
    gradeId === "" ||
    typeof exerciseId !== "string" ||
    exerciseId === "" ||
    !isInteger(questionNo, 1) ||
    (expectedQuestionNo !== undefined && questionNo !== expectedQuestionNo) ||
    !isInteger(score, 1) ||
    score > 10 ||
    typeof feedback !== "string" ||
    typeof createdAt !== "string" ||
    createdAt === ""
  ) {
    return null;
  }
  return {
    grade_id: gradeId,
    exercise_id: exerciseId,
    question_no: questionNo,
    score,
    feedback,
    created_at: createdAt,
  };
}

/** Extracts an allowlisted image media type from a Content-Type header. */
export function parseImageContentType(
  header: string | null
): AllowedImageContentType | null {
  if (header === null) {
    return null;
  }
  const mediaType = header.split(";")[0]!.trim().toLowerCase();
  return (ALLOWED_IMAGE_CONTENT_TYPES as readonly string[]).includes(mediaType)
    ? (mediaType as AllowedImageContentType)
    : null;
}

/** The learner view carries only listed fields, so nothing extra is read. */
function validQuestions(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) {
    return false;
  }
  const seen = new Set<number>();
  for (const item of value) {
    if (!isPlainObject(item)) {
      return false;
    }
    const no = item["questions_no"];
    const text = item["question_text"];
    const hasImage = item["has_image"];
    if (
      typeof no !== "number" ||
      !Number.isInteger(no) ||
      no <= 0 ||
      seen.has(no) ||
      typeof text !== "string" ||
      (hasImage !== undefined && typeof hasImage !== "boolean")
    ) {
      return false;
    }
    seen.add(no);
  }
  return true;
}

export interface SessionExercise {
  readonly snapshot: Snapshot;
  readonly attempts: AttemptSummary[];
  /** ISO date-time, or null when unparseable: no expiry warning then. */
  readonly expiresAt: Date | null;
}

export type SessionExerciseParse =
  | { status: "ok"; view: SessionExercise }
  | { status: "unsupported_type" }
  | { status: "malformed" };

/** Validates `GET session/exercise`; a malformed body is a failed request. */
export function parseSessionExercise(value: unknown): SessionExerciseParse {
  if (!isPlainObject(value) || !isPlainObject(value["data"])) {
    return { status: "malformed" };
  }
  const data = value["data"];
  const exercise = data["exercise"];
  if (!isPlainObject(exercise) || !isPlainObject(exercise["meta"])) {
    return { status: "malformed" };
  }
  const meta = exercise["meta"];
  const type = meta["type"];
  if (typeof type !== "string") {
    return { status: "malformed" };
  }
  if (!(EXERCISE_TYPES as readonly string[]).includes(type)) {
    return { status: "unsupported_type" };
  }
  const exerciseType = type as ExerciseType;
  const metaExerciseId = meta["exercise_id"];
  if (typeof metaExerciseId !== "string" || metaExerciseId === "") {
    return { status: "malformed" };
  }
  if (!validQuestions(exercise["exercise"])) {
    return { status: "malformed" };
  }
  // Session mode loads images by question number through AIHUB only, so any
  // `question_image` value is dropped before reaching the renderer.
  const questions = (exercise["exercise"] as Record<string, unknown>[]).map(
    (item) => {
      const copy: Record<string, unknown> = { ...item };
      delete copy["question_image"];
      copy["has_image"] = item["has_image"] === true;
      return copy as SnapshotQuestion;
    }
  );
  // One check decides what the renderer can show, so a question without the
  // options or annotation text its control needs is refused here too.
  if (!questionsCanRender(exerciseType, questions)) {
    return { status: "malformed" };
  }
  const attempts = data["attempts"];
  if (!Array.isArray(attempts) || attempts.length > 20) {
    return { status: "malformed" };
  }
  const summaries = attempts.map((item) =>
    parseAttemptSummary(item, exerciseType)
  );
  if (!summaries.every((item): item is AttemptSummary => item !== null)) {
    return { status: "malformed" };
  }
  const expiresAt = data["expires_at"];
  const expires =
    typeof expiresAt === "string" && !Number.isNaN(Date.parse(expiresAt))
      ? new Date(expiresAt)
      : null;
  const snapshot: Snapshot = {
    meta: {
      ...(meta as Record<string, unknown>),
      type: exerciseType,
    } as Snapshot["meta"],
    exercise: questions,
  };
  return {
    status: "ok",
    view: { snapshot, attempts: summaries, expiresAt: expires },
  };
}

export type SessionError =
  | {
      kind: "http";
      status: number;
      payload: Record<string, unknown>;
      /** The Retry-After header in seconds, when the response carried one. */
      retryAfterSeconds?: number;
    }
  | { kind: "network" };

/** The error body AIHUB sends: `{ error: { code, message, ... } }`. */
export function parseErrorPayload(
  value: unknown
): Record<string, unknown> | null {
  if (!isPlainObject(value) || !isPlainObject(value["error"])) {
    return null;
  }
  const error = value["error"];
  if (
    typeof error["code"] !== "string" ||
    typeof error["retryable"] !== "boolean"
  ) {
    return null;
  }
  return error as Record<string, unknown>;
}

function formatWait(ms: number): string {
  const minutes = Math.ceil(ms / 60000);
  return minutes >= 120
    ? `${Math.round(minutes / 60)} hours`
    : `${Math.max(minutes, 1)} minute${minutes >= 2 ? "s" : ""}`;
}

export type SessionAction = "load" | "submit" | "grade";

/**
 * Maps a failure to learner text and retryability. A 429 waits in the unit
 * the backend chose; a network failure or an unreadable body is retryable
 * with an unknown outcome.
 */
export function describeSessionFailure(
  failure: SessionError,
  action: SessionAction = "submit"
): { text: string; retryable: boolean } {
  if (failure.kind === "network") {
    return {
      text: "We could not reach the practice server. Check your connection and try again.",
      retryable: true,
    };
  }
  const { status, payload, retryAfterSeconds: header } = failure;
  const retryAfterMs =
    typeof payload["retry_after_ms"] === "number"
      ? (payload["retry_after_ms"] as number)
      : null;
  const ms = retryAfterMs ?? (header !== undefined ? header * 1000 : null);
  if (payload["code"] === "QUOTA_EXCEEDED") {
    const suffix =
      ms !== null && ms > 0
        ? ` Try again in ${formatWait(ms)}.`
        : " Try again later.";
    return {
      text: `This organization has reached its practice quota.${suffix}`,
      retryable: payload["retryable"] === true,
    };
  }
  if (status === 429) {
    const subject = action === "grade" ? "requests" : "attempts";
    if (ms !== null && ms > 0) {
      return {
        // The backend answers RATE_LIMITED for the attempt/grade limits and
        // the per-minute limits, so the cause is never named; the wait is.
        text: `Too many ${subject} right now. Try again in ${formatWait(ms)}.`,
        retryable: true,
      };
    }
    return {
      text: `Too many ${subject} right now. Try again shortly.`,
      retryable: true,
    };
  }
  if (status === 401) {
    return {
      text: "This practice session has ended. Reopen the exercise from the page it came from.",
      retryable: false,
    };
  }
  if (payload["retryable"] === true) {
    return {
      text:
        action === "grade"
          ? "The practice server did not accept the grade request. You can try again."
          : "The practice server did not accept the request. You can try again.",
      retryable: true,
    };
  }
  return {
    text:
      action === "grade"
        ? "The practice server refused this grade request. Your answer has been kept."
        : "The practice server refused the request. You cannot continue this attempt.",
    retryable: false,
  };
}
