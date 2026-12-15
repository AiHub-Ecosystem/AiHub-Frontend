import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  coveredWords,
  spanForWordRange,
  tokenizeAnnotationText,
  validateAnswers,
  words,
} from "../../embed/writing-micro/src/answers.js";
import {
  letterForIndex,
  lettersForCount,
  type Snapshot,
} from "../../embed/writing-micro/src/types.js";

interface VectorFile {
  objective: Array<{
    type: string;
    data: Snapshot;
    attempts: Array<{
      name: string;
      answers: Record<string, unknown>;
      expect: { error: string };
    }>;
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

/**
 * The pinned file is written for the server, which also scores correctness.
 * This bundle only builds and validates answers, so a vector is driven here
 * when its invalid case pins a rejection; correct cases assert acceptance.
 */
describe("pinned practice grading vectors (bundled validation)", () => {
  for (const vector of vectors.objective) {
    describe(vector.type, () => {
      for (const attempt of vector.attempts) {
        it(attempt.name, () => {
          const result = validateAnswers(vector.data, attempt.answers);
          if ("error" in attempt.expect) {
            expect(result).toEqual({
              ok: false,
              pointer: attempt.expect.error,
            });
          } else {
            expect(result).toEqual({ ok: true });
          }
        });
      }
    });
  }
});

describe("annotation answer building (UTF-16 offsets)", () => {
  const text = "Sales 📈 was rising and profits was stable.";
  const tokens = tokenizeAnnotationText(text);
  const indexOf = (word: string, from = 0) =>
    words(tokens)
      .map((token) => token.text)
      .indexOf(word, from);

  it("builds the phrase span the vectors expect, after the astral emoji", () => {
    const was = indexOf("was");
    expect(spanForWordRange(tokens, was, was + 1)).toEqual({
      start: 9,
      end: 19,
    });
    const lastWas = indexOf("was", was + 1);
    const span = spanForWordRange(tokens, lastWas, lastWas + 1)!;
    expect(text.slice(span.start, span.end)).toBe("was stable");
  });

  it("keeps adjacent single-word errors separate", () => {
    const was = indexOf("was");
    const spans = [
      spanForWordRange(tokens, was, was)!,
      spanForWordRange(tokens, was + 1, was + 1)!,
    ];
    expect(spans).toEqual([
      { start: 9, end: 12 },
      { start: 13, end: 19 },
    ]);
    expect(coveredWords(tokens, spans)).toEqual(new Set([was, was + 1]));
  });

  it("leaves punctuation outside the word span", () => {
    const stable = indexOf("stable");
    const span = spanForWordRange(tokens, stable, stable)!;
    expect(text.slice(span.start, span.end)).toBe("stable");
  });
});

describe("reorder letters", () => {
  it("continues past D by option position", () => {
    expect(letterForIndex(0)).toBe("A");
    expect(letterForIndex(4)).toBe("E");
    expect(lettersForCount(6)).toEqual(["A", "B", "C", "D", "E", "F"]);
  });
});

describe("answer length limits keep a message far below 256 KiB", () => {
  const snapshot: Snapshot = {
    meta: { type: "short_writing" },
    exercise: [{ questions_no: 1, question_text: "Write." }],
  };
  const gap: Snapshot = {
    meta: { type: "gap_filling" },
    exercise: [{ questions_no: 1, question_text: "Fill." }],
  };

  it("caps short_writing at 1500 characters", () => {
    expect(validateAnswers(snapshot, { "1": "x".repeat(1500) }).ok).toBe(true);
    expect(validateAnswers(snapshot, { "1": "x".repeat(1501) }).ok).toBe(false);
  });

  it("caps a gap_filling answer", () => {
    expect(validateAnswers(gap, { "1": "x".repeat(500) }).ok).toBe(true);
    expect(validateAnswers(gap, { "1": "x".repeat(501) }).ok).toBe(false);
  });
});
