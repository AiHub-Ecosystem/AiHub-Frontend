import { isPlainObject } from "./protocol.js";
import { rulesFor } from "./answers.js";
import {
  EXERCISE_TYPES,
  type ExerciseType,
  type Snapshot,
  type SnapshotQuestion,
} from "./types.js";

export interface ExtractedSnapshot {
  snapshot: Snapshot;
  exerciseId?: string;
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

function optionsAreRenderable(
  type: ExerciseType,
  questions: SnapshotQuestion[]
): boolean {
  const { hasUsableOptions } = rulesFor(type);
  return questions.every((question) => hasUsableOptions?.(question) ?? true);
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
  if (!validQuestions(exercise) || !optionsAreRenderable(type, exercise)) {
    return null;
  }
  const idCandidate =
    payload["exercise_id"] ?? data["exercise_id"] ?? meta["exercise_id"];
  return {
    snapshot: {
      meta: { ...meta, type },
      exercise,
    },
    exerciseId:
      typeof idCandidate === "string" && idCandidate !== ""
        ? idCandidate
        : undefined,
  };
}
