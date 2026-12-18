import { describe, expect, it } from "vitest";

import {
  parseCreateExerciseBody,
  parseSubmitAttemptBody,
  PracticeBoundaryError,
  stripExerciseData,
} from "@/lib/writing-practice-gateway";

describe("stripExerciseData", () => {
  it("keeps only what the iframe renders, never keys or explanations", () => {
    const stripped = stripExerciseData({
      meta: { id: "provider-1", type: "gap_filling", exercise_id: "ex-1" },
      exercise: [
        {
          questions_no: 1,
          question_text: "It is ____.",
          question_image: null,
          options: { A: "one", B: "two" },
          hint: ["verb agreement"],
          correct: ["increases"],
          explanation: "The answer is increases.",
        },
      ],
      planned_types: ["gap_filling"],
    });

    expect(stripped.exercise).toEqual([
      {
        questions_no: 1,
        question_text: "It is ____.",
        question_image: null,
        options: { A: "one", B: "two" },
        hint: ["verb agreement"],
      },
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
    exerciseIndex: 1,
    topic: "Environment",
    writingTask: 2,
    criterion: "coherence_cohesion",
    errorCode: "CC03",
  };

  it("accepts a valid body", () => {
    expect(parseCreateExerciseBody(valid)).toEqual(valid);
  });

  it.each([
    ["zero index", { ...valid, exerciseIndex: 0 }],
    ["bad task", { ...valid, writingTask: 3 }],
    ["missing criterion", { ...valid, criterion: "" }],
    ["missing error code", { ...valid, errorCode: "" }],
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

  it("takes the exercise id from the session when the iframe omits it", () => {
    expect(
      parseSubmitAttemptBody(
        { attemptKey: "attempt-key-1", answers: {} },
        "123e4567-e89b-52d3-a456-426614174000"
      )
    ).toMatchObject({ exerciseId: "123e4567-e89b-52d3-a456-426614174000" });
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
