import { isPlainObject } from "./protocol.js";
import {
  EXERCISE_TYPES,
  listOptions,
  recordOptions,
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

function hasUsableOptions(
  type: ExerciseType,
  questions: SnapshotQuestion[]
): boolean {
  for (const question of questions) {
    if (
      (type === "multiple_choice_single" ||
        type === "multiple_choice_multiple") &&
      recordOptions(question).length === 0
    ) {
      return false;
    }
    if (
      (type === "choose_from_list" || type === "reorder") &&
      listOptions(question).length === 0
    ) {
      return false;
    }
    if (
      type === "annotation" &&
      typeof question.text_for_annotation !== "string"
    ) {
      return false;
    }
  }
  return true;
}

export function extractSnapshot(
  payload: Record<string, unknown>
): ExtractedSnapshot | null {
  const data = isPlainObject(payload["data"]) ? payload["data"] : payload;
  const meta = data["meta"];
  if (!isPlainObject(meta) || !isExerciseType(meta["type"])) {
    return null;
  }
  const exercise = data["exercise"];
  if (!validQuestions(exercise) || !hasUsableOptions(meta["type"], exercise)) {
    return null;
  }
  const idCandidate =
    payload["exercise_id"] ?? data["exercise_id"] ?? meta["exercise_id"];
  return {
    snapshot: {
      meta: meta as Snapshot["meta"],
      exercise,
    },
    exerciseId:
      typeof idCandidate === "string" && idCandidate !== ""
        ? idCandidate
        : undefined,
  };
}
