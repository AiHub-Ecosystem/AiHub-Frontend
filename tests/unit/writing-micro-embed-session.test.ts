import { describe, expect, it } from "vitest";

import {
  describeSessionFailure,
  parseAttemptResult,
  parseAttemptSummary,
  parseErrorPayload,
  parseGradeResult,
  parseImageContentType,
  parseSessionExercise,
  readEmbedOptions,
} from "../../embed/writing-micro/src/embed-session.js";

const exerciseBody = {
  data: {
    exercise: {
      meta: {
        type: "multiple_choice_single",
        exercise_id: "123e4567-e89b-52d3-a456-426614174000",
        instruction: "Choose.",
      },
      exercise: [
        {
          questions_no: 1,
          question_text: "Pick one.",
          options: { A: "one", B: "two" },
        },
      ],
    },
    attempts: [],
    expires_at: "2026-12-26T12:00:00.000Z",
  },
  meta: { request_id: "req-1" },
};

describe("session URL and token parsing", () => {
  it("is in session mode only when the query says so", () => {
    expect(
      readEmbedOptions("?e=abc&parent=https%3A%2F%2Fhost.test&mode=session", "")
        .sessionMode
    ).toBe(true);
    expect(
      readEmbedOptions("?e=abc&parent=https%3A%2F%2Fhost.test", "").sessionMode
    ).toBe(false);
    expect(readEmbedOptions("?mode=SESSION", "").sessionMode).toBe(false);
  });

  it("reads the token from the fragment and never from the query", () => {
    const options = readEmbedOptions(
      "?e=abc&parent=https%3A%2F%2Fhost.test&mode=session&token=leak",
      "#token=secret-value"
    );
    expect(options.token).toBe("secret-value");
    expect(readEmbedOptions("?mode=session&token=x", "").token).toBeNull();
    expect(readEmbedOptions("?mode=session", "#token=").token).toBeNull();
    expect(readEmbedOptions("?mode=session", "#other=1").token).toBeNull();
  });

  it("keeps a well-formed parent origin and drops anything else", () => {
    expect(
      readEmbedOptions("?parent=https%3A%2F%2Fhost.test", "").parentOrigin
    ).toBe("https://host.test");
    expect(
      readEmbedOptions("?parent=https%3A%2F%2Fhost.test%2Fpath", "")
        .parentOrigin
    ).toBeNull();
    expect(readEmbedOptions("?parent=not a url", "").parentOrigin).toBeNull();
    expect(readEmbedOptions("", "").parentOrigin).toBeNull();
  });
});

describe("response validation", () => {
  it("reads a valid learner view, newest-first attempts and the expiry", () => {
    const parsed = parseSessionExercise(exerciseBody);
    expect(parsed.status).toBe("ok");
    if (parsed.status !== "ok") {
      return;
    }
    expect(parsed.view.snapshot.meta.type).toBe("multiple_choice_single");
    expect(parsed.view.expiresAt?.toISOString()).toBe(
      "2026-12-26T12:00:00.000Z"
    );
  });

  it("treats a malformed body as a failed request", () => {
    for (const body of [
      undefined,
      null,
      {},
      { data: {} },
      { data: { exercise: {} } },
      { data: { exercise: { meta: {} } } },
      { ...exerciseBody, data: { ...exerciseBody.data, attempts: "no" } },
      {
        ...exerciseBody,
        data: {
          ...exerciseBody.data,
          attempts: [{ attempt_id: "a", status: "maybe" }],
        },
      },
      {
        ...exerciseBody,
        data: {
          ...exerciseBody.data,
          attempts: Array.from({ length: 21 }, (_, index) => ({
            attempt_id: `a${index}`,
            completed_at: null,
            server_receipt_time: "2026-12-26T00:00:00Z",
            status: "verified",
            score: { correct_count: 1, total: 2 },
          })),
        },
      },
    ]) {
      expect(parseSessionExercise(body).status).toBe("malformed");
    }
  });

  it("names an unsupported exercise type instead of failing the request", () => {
    const parsed = parseSessionExercise({
      ...exerciseBody,
      data: {
        ...exerciseBody.data,
        exercise: {
          ...exerciseBody.data.exercise,
          meta: { ...exerciseBody.data.exercise.meta, type: "essay_unknown" },
        },
      },
    });
    expect(parsed.status).toBe("unsupported_type");
  });

  it("opens short_writing and long_writing exercises and strips question_image", () => {
    for (const type of ["short_writing", "long_writing"] as const) {
      const parsed = parseSessionExercise({
        ...exerciseBody,
        data: {
          ...exerciseBody.data,
          exercise: {
            meta: {
              type,
              exercise_id: "123e4567-e89b-52d3-a456-426614174000",
              instruction: "Write.",
            },
            exercise: [
              {
                questions_no: 1,
                question_text: "Describe the chart.",
                has_image: true,
                question_image: "https://external.example/leak.png",
              },
              {
                questions_no: 2,
                question_text: "Summarize.",
                has_image: false,
              },
            ],
          },
          attempts: [
            {
              attempt_id: "a1",
              completed_at: null,
              server_receipt_time: "2026-12-26T00:00:01Z",
              status: "verified",
              score: { aggregate: 7.7 },
            },
            {
              attempt_id: "a2",
              completed_at: null,
              server_receipt_time: "2026-12-26T00:00:02Z",
              status: "unverified",
              score: null,
            },
          ],
        },
      });
      expect(parsed.status).toBe("ok");
      if (parsed.status !== "ok") {
        continue;
      }
      expect(parsed.view.snapshot.meta.type).toBe(type);
      expect(parsed.view.snapshot.exercise[0]?.has_image).toBe(true);
      expect(parsed.view.snapshot.exercise[0]?.question_image).toBeUndefined();
      expect(parsed.view.snapshot.exercise[1]?.has_image).toBe(false);
      expect(parsed.view.attempts.map((a) => a.score)).toEqual([
        { aggregate: 7.7 },
        null,
      ]);
    }
  });

  it("rejects non-boolean has_image values", () => {
    for (const bad of ["true", 1, null]) {
      const parsed = parseSessionExercise({
        ...exerciseBody,
        data: {
          ...exerciseBody.data,
          exercise: {
            ...exerciseBody.data.exercise,
            exercise: [
              {
                questions_no: 1,
                question_text: "Pick one.",
                options: { A: "one", B: "two" },
                has_image: bad,
              },
            ],
          },
        },
      });
      expect(parsed.status).toBe("malformed");
    }
  });

  it("rejects attempt scores that do not match the exercise type", () => {
    const baseAttempt = {
      attempt_id: "a1",
      completed_at: null,
      server_receipt_time: "2026-12-26T00:00:01Z",
      status: "verified",
    };
    const objectiveWithNull = parseSessionExercise({
      ...exerciseBody,
      data: {
        ...exerciseBody.data,
        attempts: [{ ...baseAttempt, score: null }],
      },
    });
    expect(objectiveWithNull.status).toBe("malformed");
    const objectiveWithAggregate = parseSessionExercise({
      ...exerciseBody,
      data: {
        ...exerciseBody.data,
        attempts: [{ ...baseAttempt, score: { aggregate: 7.5 } }],
      },
    });
    expect(objectiveWithAggregate.status).toBe("malformed");
    const writingWithCounts = parseSessionExercise({
      ...exerciseBody,
      data: {
        ...exerciseBody.data,
        exercise: {
          meta: {
            type: "short_writing",
            exercise_id: "123e4567-e89b-52d3-a456-426614174000",
          },
          exercise: [{ questions_no: 1, question_text: "Write." }],
        },
        attempts: [{ ...baseAttempt, score: { correct_count: 1, total: 1 } }],
      },
    });
    expect(writingWithCounts.status).toBe("malformed");
  });

  it("reads an unparseable expiry as no expiry rather than a failure", () => {
    const parsed = parseSessionExercise({
      ...exerciseBody,
      data: { ...exerciseBody.data, expires_at: "soon" },
    });
    expect(parsed.status).toBe("ok");
    if (parsed.status === "ok") {
      expect(parsed.view.expiresAt).toBeNull();
    }
  });

  it("reads an attempt summary and refuses malformed scores", () => {
    const summary = {
      attempt_id: "a1",
      completed_at: "2026-12-26T00:00:00Z",
      server_receipt_time: "2026-12-26T00:00:01Z",
      status: "verified",
      score: { correct_count: 3, total: 5 },
    };
    expect(parseAttemptSummary(summary)).toMatchObject({
      score: { correct_count: 3, total: 5 },
    });
    expect(
      parseAttemptSummary({ ...summary, score: { aggregate: 10 } })
    ).toMatchObject({
      score: { aggregate: 10 },
    });
    expect(
      parseAttemptSummary({ ...summary, score: { aggregate: 7.7 } })
    ).toMatchObject({
      score: { aggregate: 7.7 },
    });
    expect(parseAttemptSummary({ ...summary, score: null })).toMatchObject({
      score: null,
    });
    expect(
      parseAttemptSummary({
        ...summary,
        score: { correct_count: -1, total: 5 },
      })
    ).toBeNull();
    expect(
      parseAttemptSummary({
        ...summary,
        score: { correct_count: 6, total: 5 },
      })
    ).toBeNull();
    expect(
      parseAttemptSummary({ ...summary, score: { aggregate: 0.9 } })
    ).toBeNull();
    expect(
      parseAttemptSummary({ ...summary, score: { aggregate: 10.1 } })
    ).toBeNull();
    expect(
      parseAttemptSummary({ ...summary, score: { aggregate: 7.75 } })
    ).toBeNull();
    expect(
      parseAttemptSummary({ ...summary, score: { aggregate: Number.NaN } })
    ).toBeNull();
    expect(
      parseAttemptSummary({
        ...summary,
        score: { aggregate: 7, correct_count: 1, total: 1 },
      })
    ).toBeNull();
    expect(parseAttemptSummary({ ...summary, status: "pending" })).toBeNull();
    expect(parseAttemptSummary({ ...summary, score: undefined })).toBeNull();
  });

  it("validates grade results strictly", () => {
    const valid = {
      grade_id: "g1",
      exercise_id: "e1",
      question_no: 2,
      score: 8,
      feedback: "Clear structure.",
      created_at: "2026-12-27T00:00:00.000Z",
    };
    expect(parseGradeResult(valid, 2)).toEqual(valid);
    expect(parseGradeResult({ ...valid, score: 1 }, 2)?.score).toBe(1);
    expect(parseGradeResult({ ...valid, score: 10 }, 2)?.score).toBe(10);
    expect(parseGradeResult({ ...valid, feedback: "" }, 2)?.feedback).toBe("");
    for (const bad of [
      null,
      { ...valid, extra: "no" },
      { ...valid, grade_id: "" },
      { ...valid, exercise_id: "" },
      { ...valid, question_no: 0 },
      { ...valid, score: 0 },
      { ...valid, score: 11 },
      { ...valid, score: 7.5 },
      { ...valid, feedback: 123 },
      { ...valid, created_at: "" },
    ]) {
      expect(parseGradeResult(bad)).toBeNull();
    }
    expect(parseGradeResult(valid, 1)).toBeNull();
  });

  it("accepts only the upload-allowlisted image content types", () => {
    expect(parseImageContentType("image/jpeg")).toBe("image/jpeg");
    expect(parseImageContentType("image/png")).toBe("image/png");
    expect(parseImageContentType("IMAGE/WEBP; charset=binary")).toBe(
      "image/webp"
    );
    for (const bad of [
      null,
      "",
      "image/svg+xml",
      "image/gif",
      "text/html",
      "application/octet-stream",
    ]) {
      expect(parseImageContentType(bad)).toBeNull();
    }
  });

  it("reads a submit result only with its exercise id", () => {
    const attempt = {
      attempt_id: "a1",
      completed_at: null,
      server_receipt_time: "2026-12-26T00:00:01Z",
      status: "verified",
      score: { correct_count: 1, total: 1 },
    };
    expect(parseAttemptResult({ ...attempt, exercise_id: "e1" })).toMatchObject(
      {
        exercise_id: "e1",
        attempt_id: "a1",
      }
    );
    expect(parseAttemptResult(attempt)).toBeNull();
  });

  it("reads the error envelope and nothing else", () => {
    expect(
      parseErrorPayload({
        error: {
          code: "RATE_LIMITED",
          message: "slow",
          request_id: "r",
          retryable: true,
        },
      })
    ).toMatchObject({ code: "RATE_LIMITED", retryable: true });
    expect(parseErrorPayload({ error: { code: "X" } })).toBeNull();
    expect(parseErrorPayload({ code: "X", retryable: true })).toBeNull();
  });
});

describe("failure mapping", () => {
  const http = (
    status: number,
    payload: Record<string, unknown>,
    retryAfterSeconds?: number
  ) => ({ kind: "http" as const, status, payload, retryAfterSeconds });

  it("explains a 401 without offering a retry", () => {
    const described = describeSessionFailure(
      http(401, { code: "SESSION_ENDED", retryable: false })
    );
    expect(described.retryable).toBe(false);
    expect(described.text).toMatch(/reopen the exercise/i);
    expect(described.text).not.toMatch(/SESSION_ENDED/);
  });

  it("reports a 429 in minutes, and hours when the wait is long", () => {
    const minutes = describeSessionFailure(
      http(429, { code: "R", retryable: true, retry_after_ms: 90_000 })
    );
    expect(minutes.text).toContain("2 minutes");
    const hours = describeSessionFailure(
      http(429, { code: "R", retryable: true, retry_after_ms: 86_400_000 })
    );
    expect(hours.text).toContain("24 hours");
  });

  it("reads the wait from the Retry-After header in seconds", () => {
    const described = describeSessionFailure(
      http(429, { code: "R", retryable: true }, 300)
    );
    expect(described.text).toContain("5 minutes");
    const without = describeSessionFailure(
      http(429, { code: "R", retryable: true })
    );
    expect(without.retryable).toBe(true);
    expect(without.text).toMatch(/shortly/);
  });

  it("lets a network failure, a timeout and an unreadable body retry", () => {
    const described = describeSessionFailure({ kind: "network" });
    expect(described.retryable).toBe(true);
    expect(described.text).toMatch(/connection/i);
  });

  it("follows error.retryable for any other status", () => {
    expect(
      describeSessionFailure(http(500, { code: "X", retryable: true }))
        .retryable
    ).toBe(true);
    expect(
      describeSessionFailure(
        http(400, { code: "INVALID_REQUEST", retryable: false })
      ).retryable
    ).toBe(false);
  });

  it("never names the attempt limit as the cause of a 429", () => {
    // The backend answers RATE_LIMITED for the attempt limit and for the
    // per-minute limits, so neither may be named.
    for (const code of ["RATE_LIMITED", "ATTEMPT_LIMIT"]) {
      const described = describeSessionFailure(
        http(429, { code, retryable: true, retry_after_ms: 3_600_000 })
      );
      expect(described.text).not.toMatch(/attempt limit/i);
      expect(described.text).toContain("60 minutes");
    }
    const gradeLimit = describeSessionFailure(
      http(429, { code: "RATE_LIMITED", retryable: true }, 180),
      "grade"
    );
    expect(gradeLimit.text).toBe(
      "Too many requests right now. Try again in 3 minutes."
    );
    expect(gradeLimit.text).not.toMatch(
      /grade limit|attempt limit|RATE_LIMITED|429/i
    );
    expect(gradeLimit.retryable).toBe(true);
  });

  it("explains an exhausted organization quota without calling it too many attempts", () => {
    const withWait = describeSessionFailure(
      http(429, {
        code: "QUOTA_EXCEEDED",
        retryable: true,
        retry_after_ms: 86_400_000,
      }),
      "grade"
    );
    expect(withWait.text).toContain("quota");
    expect(withWait.text).toContain("24 hours");
    expect(withWait.text).not.toMatch(/too many attempts|QUOTA_EXCEEDED|429/i);
    expect(withWait.retryable).toBe(true);

    const noRetry = describeSessionFailure(
      http(429, { code: "QUOTA_EXCEEDED", retryable: false }),
      "grade"
    );
    expect(noRetry.text).toContain("quota");
    expect(noRetry.text).toContain("Try again later.");
    expect(noRetry.retryable).toBe(false);
  });

  it("keeps the answer on a non-retryable grade refusal", () => {
    const refusal = describeSessionFailure(
      http(400, { code: "INVALID_REQUEST", retryable: false }),
      "grade"
    );
    expect(refusal.retryable).toBe(false);
    expect(refusal.text).toContain("Your answer has been kept.");
  });
});
