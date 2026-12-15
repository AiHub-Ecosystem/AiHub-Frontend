import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  aggregateShortWriting,
  letterForIndex,
  lettersForCount,
  scoreObjective,
  spansFromSelectedWords,
  tokenizeAnnotationText,
  validateAnswers,
  type Snapshot,
} from "../../embed/writing-micro/src/answers.js";

interface VectorFile {
  objective: Array<{
    type: string;
    data: Snapshot;
    attempts: Array<{
      name: string;
      answers: Record<string, unknown>;
      expect:
        | {
            correct_count: number;
            total: number;
            questions: Record<string, string>;
          }
        | { error: string };
    }>;
  }>;
  short_writing_aggregates: Array<{
    name: string;
    questions: Record<string, number | string>;
    expect: {
      status: string;
      aggregate: number | null;
      reasons: Record<string, string>;
    };
  }>;
}

const vectors = JSON.parse(
  readFileSync(
    new URL(
      "../../embed/writing-micro/fixtures/practice-grading-vectors.v1.json",
      import.meta.url
    ),
    "utf8"
  )
) as VectorFile;

describe("pinned practice grading vectors (objective)", () => {
  for (const vector of vectors.objective) {
    describe(vector.type, () => {
      for (const attempt of vector.attempts) {
        it(attempt.name, () => {
          if ("error" in attempt.expect) {
            expect(validateAnswers(vector.data, attempt.answers)).toEqual({
              ok: false,
              pointer: attempt.expect.error,
            });
            expect(scoreObjective(vector.data, attempt.answers)).toEqual({
              ok: false,
              pointer: attempt.expect.error,
            });
          } else {
            expect(validateAnswers(vector.data, attempt.answers)).toEqual({
              ok: true,
            });
            expect(scoreObjective(vector.data, attempt.answers)).toEqual({
              ok: true,
              correct_count: attempt.expect.correct_count,
              total: attempt.expect.total,
              questions: attempt.expect.questions,
            });
          }
        });
      }
    });
  }
});

describe("pinned short_writing aggregates", () => {
  for (const vector of vectors.short_writing_aggregates) {
    it(vector.name, () => {
      expect(aggregateShortWriting(vector.questions)).toEqual(vector.expect);
    });
  }
});

describe("annotation answer building (UTF-16 offsets)", () => {
  it("turns selected words into spans, merging contiguous words", () => {
    const text = "Sales 📈 was rising and profits was stable.";
    const tokens = tokenizeAnnotationText(text);
    const words = tokens.filter((token) => token.text.trim().length > 0);
    const selected = new Set(
      words
        .map((token, index) => ({ token, index }))
        .filter(({ token }) => token.text === "was" || token.text === "rising")
        .slice(0, 2)
        .map(({ index }) => index)
    );
    expect(spansFromSelectedWords(tokens, selected)).toEqual([
      { start: 9, end: 19 },
    ]);
  });
});

describe("reorder letters", () => {
  it("continues past D by option position", () => {
    expect(letterForIndex(0)).toBe("A");
    expect(letterForIndex(4)).toBe("E");
    expect(lettersForCount(6)).toEqual(["A", "B", "C", "D", "E", "F"]);
  });
});

describe("short_writing answer limit", () => {
  const snapshot: Snapshot = {
    meta: { type: "short_writing" },
    exercise: [
      {
        questions_no: 1,
        question_text: "Write.",
        correct: { sample_answer: "x" },
      },
    ],
  };

  it("accepts a 1500 character answer and rejects a longer one", () => {
    expect(validateAnswers(snapshot, { "1": "x".repeat(1500) })).toEqual({
      ok: true,
    });
    expect(validateAnswers(snapshot, { "1": "x".repeat(1501) })).toEqual({
      ok: false,
      pointer: "/answers/1",
    });
  });
});
