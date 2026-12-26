import { isPlainObject } from "./protocol.js";
import { rulesFor } from "./answers.js";
import {
  EXERCISE_TYPES,
  type AttemptSummary,
  type ExerciseType,
  type Snapshot,
  type SnapshotQuestion,
} from "./types.js";

export interface ExtractedSnapshot {
  snapshot: Snapshot;
  exerciseId?: string;
  /** Present only for a standalone exercise; newest first. */
  attempts?: AttemptSummary[];
}

/**
 * The attempt fields the history shows, or null when they cannot be shown.
 * Unknown fields are dropped here, so stored answers never reach the view.
 */
export function attemptSummary(value: unknown): AttemptSummary | null {
  if (
    !isPlainObject(value) ||
    typeof value["attempt_id"] !== "string" ||
    typeof value["status"] !== "string"
  ) {
    return null;
  }
  const aggregate = value["aggregate"];
  const receivedAt = value["server_receipt_time"];
  return {
    attempt_id: value["attempt_id"],
    status: value["status"],
    aggregate: typeof aggregate === "number" ? aggregate : null,
    ...(typeof receivedAt === "string"
      ? { server_receipt_time: receivedAt }
      : {}),
  };
}

export function isExerciseType(value: unknown): value is ExerciseType {
  return (
    typeof value === "string" &&
    (EXERCISE_TYPES as readonly string[]).includes(value)
  );
}

function validQuestions(value: unknown): value is SnapshotQuestion[] {
  if (!Array.isArray(value) || value.length === 0) {
    return false;
  }
  const seen = new Set<number>();
  for (const item of value) {
    if (!isPlainObject(item)) {
      return false;
    }
    const no = item["questions_no"];
    if (
      typeof no !== "number" ||
      !Number.isInteger(no) ||
      no <= 0 ||
      seen.has(no) ||
      typeof item["question_text"] !== "string"
    ) {
      return false;
    }
    seen.add(no);
  }
  return true;
}

/** True when every question has what its control needs to be shown. */
export function questionsCanRender(
  type: ExerciseType,
  questions: SnapshotQuestion[]
): boolean {
  const { canRender } = rulesFor(type);
  return questions.every((question) => canRender?.(question) ?? true);
}

export function extractSnapshot(
  payload: Record<string, unknown>
): ExtractedSnapshot | null {
  const data = isPlainObject(payload["data"]) ? payload["data"] : payload;
  const meta = data["meta"];
  const type = isPlainObject(meta) ? meta["type"] : undefined;
  if (!isPlainObject(meta) || !isExerciseType(type)) {
    return null;
  }
  const exercise = data["exercise"];
  if (!validQuestions(exercise) || !questionsCanRender(type, exercise)) {
    return null;
  }
  const idCandidate =
    payload["exercise_id"] ?? data["exercise_id"] ?? meta["exercise_id"];
  const exerciseId =
    typeof idCandidate === "string" && idCandidate !== ""
      ? idCandidate
      : undefined;
  const snapshot = { meta: { ...meta, type }, exercise };

  // Long Writing has no practice session, so it exists only as the standalone
  // variant, which is addressed by its stored id; no other type may claim it.
  const variant = payload["variant"];
  if (type !== "long_writing") {
    return variant === undefined ? { snapshot, exerciseId } : null;
  }
  if (variant !== "standalone" || exerciseId === undefined) {
    return null;
  }
  const history = payload["attempts"] ?? [];
  if (!Array.isArray(history)) {
    return null;
  }
  const attempts = history.map(attemptSummary);
  return attempts.every((attempt) => attempt !== null)
    ? { snapshot, exerciseId, attempts }
    : null;
}
