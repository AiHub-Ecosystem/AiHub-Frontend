import { describe, expect, it } from "vitest";

import {
  parseCreateExerciseBody,
  parseSubmitAttemptBody,
  PracticeBoundaryError,
  stripExerciseData,
} from "@/lib/writing-practice-gateway";

describe("stripExerciseData", () => {
  it("keeps only number, text, and image per row", () => {
    const stripped = stripExerciseData({
      meta: { id: "provider-1", type: "gap_filling", exercise_id: "ex-1" },
      exercise: [
        {
          questions_no: 1,
          question_text: "It is ____.",
          question_image: null,
          correct: ["increases"],
          explanation: "The answer is increases.",
          hint: ["verb agreement"],
        },
      ],
      planned_types: ["gap_filling"],
    });

    expect(stripped.exercise).toEqual([
      { questions_no: 1, question_text: "It is ____.", question_image: null },
    ]);
    const serialized = JSON.stringify(stripped);
    expect(serialized).not.toContain("increases");
    expect(serialized).not.toContain("correct");
    expect(serialized).not.toContain("explanation");
  });

  it("refuses malformed upstream data", () => {
    expect(() => stripExerciseData({ meta: {}, exercise: "nope" })).toThrow(
      PracticeBoundaryError
    );
  });
});

describe("parseCreateExerciseBody", () => {
  const valid = {
    sessionId: "11111111-1111-4111-8111-111111111111",
    exerciseIndex: 1,
    topic: "Environment",
    writingTask: 2,
    criterion: "coherence_cohesion",
    errorCode: "CC03",
    idempotencyKey: "key-1",
  };

  it("accepts a valid body", () => {
    expect(parseCreateExerciseBody(valid)).toEqual(valid);
  });

  it.each([
    ["bad session id", { ...valid, sessionId: "not-a-uuid" }],
    ["zero index", { ...valid, exerciseIndex: 0 }],
    ["bad task", { ...valid, writingTask: 3 }],
    ["missing key", { ...valid, idempotencyKey: "" }],
  ])("rejects %s", (_label, body) => {
    expect(() => parseCreateExerciseBody(body)).toThrow(PracticeBoundaryError);
  });
});

describe("parseSubmitAttemptBody", () => {
  it("accepts a valid submission", () => {
    expect(
      parseSubmitAttemptBody({
        exerciseId: "123e4567-e89b-52d3-a456-426614174000",
        attemptKey: "attempt-key-1",
        answers: { "1": "increases" },
        durationMs: 1000,
      })
    ).toMatchObject({ attemptKey: "attempt-key-1" });
  });

  it.each([
    ["bad exercise id", { exerciseId: "nope", attemptKey: "k", answers: {} }],
    [
      "array answers",
      {
        exerciseId: "123e4567-e89b-52d3-a456-426614174000",
        attemptKey: "k",
        answers: [{ question_no: 1, answer: "increases" }],
      },
    ],
    [
      "wrong answer type",
      {
        exerciseId: "123e4567-e89b-52d3-a456-426614174000",
        attemptKey: "k",
        answers: { "1": 42 },
      },
    ],
    [
      "negative duration",
      {
        exerciseId: "123e4567-e89b-52d3-a456-426614174000",
        attemptKey: "k",
        answers: {},
        durationMs: -1,
      },
    ],
  ])("rejects %s", (_label, body) => {
    expect(() => parseSubmitAttemptBody(body)).toThrow(PracticeBoundaryError);
  });
});
