/**
 * Session mode (ADR-0283): the iframe calls AIHUB directly with the token
 * from the URL fragment. Validation lives here so the transport and Session
 * never trust a raw body; answers and rendering stay in the modules that
 * already own them.
 */
import { isPlainObject } from "./protocol.js";
import type { AttemptSummary, ExerciseType, Snapshot } from "./types.js";

export interface EmbedSessionOptions {
  /** `true` when the URL carries `mode=session`. */
  readonly sessionMode: boolean;
  readonly exerciseId: string | null;
  readonly parentOrigin: string | null;
  /** The fragment token, for the Authorization header only. */
  readonly token: string | null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads the contract URL; a missing token is null so Session can refuse. */
export function readEmbedOptions(search: string, hash: string): EmbedSessionOptions {
  const query = new URLSearchParams(search);
  const exerciseId = query.get("e");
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
    exerciseId:
      typeof exerciseId === "string" && UUID_PATTERN.test(exerciseId)
        ? exerciseId.toLowerCase()
        : null,
    parentOrigin,
    token: token && token !== "" ? token : null,
  };
}

function isInteger(value: unknown, min = 0): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min;
}

/** One attempt summary: `completed_at` is a date string or null. */
export function parseAttemptSummary(value: unknown): AttemptSummary | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const id = value["attempt_id"];
  const status = value["status"];
  const score = value["score"];
  if (
    typeof id !== "string" ||
    id === "" ||
    (status !== "verified" && status !== "unverified") ||
    !isPlainObject(score) ||
    !isInteger(score["correct_count"]) ||
    !isInteger(score["total"])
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
    score: {
      correct_count: score["correct_count"],
      total: score["total"],
    },
  };
}

/** A submit result is an attempt plus the exercise it belongs to. */
export function parseAttemptResult(
  value: unknown
): (AttemptSummary & { exercise_id: string }) | null {
  const attempt = parseAttemptSummary(value);
  if (!attempt || !isPlainObject(value)) {
    return null;
  }
  const exerciseId = value["exercise_id"];
  if (typeof exerciseId !== "string" || exerciseId === "") {
    return null;
  }
  return { ...attempt, exercise_id: exerciseId };
}

const OBJECTIVE_TYPES: readonly ExerciseType[] = [
  "multiple_choice_single",
  "multiple_choice_multiple",
  "choose_from_list",
  "gap_filling",
  "annotation",
  "reorder",
];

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
    if (
      typeof no !== "number" ||
      !Number.isInteger(no) ||
      no <= 0 ||
      seen.has(no) ||
      typeof text !== "string"
    ) {
      return false;
    }
    seen.add(no);
    if (item["question_image"] !== undefined && item["question_image"] !== null) {
      if (typeof item["question_image"] !== "string") {
        return false;
      }
    }
    if (item["options"] !== undefined) {
      const options = item["options"];
      const record =
        isPlainObject(options) &&
        Object.entries(options).every(
          ([, text]) => typeof text === "string"
        );
      const list =
        Array.isArray(options) && options.every((t) => typeof t === "string");
      if (!record && !list) {
        return false;
      }
    }
    if (item["hint"] !== undefined) {
      if (
        !Array.isArray(item["hint"]) ||
        !item["hint"].every((hint) => typeof hint === "string")
      ) {
        return false;
      }
    }
    if (
      item["text_for_annotation"] !== undefined &&
      typeof item["text_for_annotation"] !== "string"
    ) {
      return false;
    }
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
  /** ADR-0283 rollout: only the objective types can be opened in a session. */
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
  if (!(OBJECTIVE_TYPES as readonly string[]).includes(type)) {
    return { status: "unsupported_type" };
  }
  const metaExerciseId = meta["exercise_id"];
  if (typeof metaExerciseId !== "string" || metaExerciseId === "") {
    return { status: "malformed" };
  }
  if (!validQuestions(exercise["exercise"])) {
    return { status: "malformed" };
  }
  const attempts = data["attempts"];
  if (!Array.isArray(attempts) || attempts.length > 20) {
    return { status: "malformed" };
  }
  const summaries = attempts.map(parseAttemptSummary);
  if (!summaries.every((item): item is AttemptSummary => item !== null)) {
    return { status: "malformed" };
  }
  const expiresAt = data["expires_at"];
  const expires =
    typeof expiresAt === "string" && !Number.isNaN(Date.parse(expiresAt))
      ? new Date(expiresAt)
      : null;
  const snapshot: Snapshot = {
    meta: { ...(meta as Record<string, unknown>), type } as Snapshot["meta"],
    exercise: exercise["exercise"] as Snapshot["exercise"],
  };
  return {
    status: "ok",
    view: { snapshot, attempts: summaries, expiresAt: expires },
  };
}

/** How long to wait before the once-only warning, or null when never. */
export function expiryWarningDelay(
  expiresAt: Date | null,
  now: number,
  leadMs: number
): number | null {
  if (!expiresAt) {
    return null;
  }
  const remaining = expiresAt.getTime() - now - leadMs;
  return remaining > 0 ? remaining : null;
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
export function parseErrorPayload(value: unknown): Record<string, unknown> | null {
  if (!isPlainObject(value) || !isPlainObject(value["error"])) {
    return null;
  }
  const error = value["error"];
  if (typeof error["code"] !== "string" || typeof error["retryable"] !== "boolean") {
    return null;
  }
  return error as Record<string, unknown>;
}

/**
 * Maps a failure to learner text and retryability. A 429 waits in the unit
 * the backend chose; a network failure or an unreadable body is retryable
 * with an unknown outcome.
 */
export function describeSessionFailure(
  failure: SessionError,
  headerSeconds: number | null = failureRetryAfter(failure)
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
  if (status === 429) {
    const seconds = headerSeconds ?? header ?? null;
    const ms = retryAfterMs ?? (seconds !== null ? seconds * 1000 : null);
    if (ms !== null && ms > 0) {
      const minutes = Math.ceil(ms / 60000);
      const wait =
        minutes >= 120
          ? `${Math.round(minutes / 60)} hours`
          : `${Math.max(minutes, 1)} minute${minutes >= 2 ? "s" : ""}`;
      return {
        text: `You have reached the attempt limit for this exercise. Try again in ${wait}.`,
        retryable: true,
      };
    }
    return {
      text: "You have reached the attempt limit for this exercise. Try again shortly.",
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
      text: "The practice server did not accept the request. You can try again.",
      retryable: true,
    };
  }
  return {
    text: "The practice server refused the request. You cannot continue this attempt.",
    retryable: false,
  };
}

function failureRetryAfter(failure: SessionError): number | null {
  return failure.kind === "http" ? (failure.retryAfterSeconds ?? null) : null;
}
