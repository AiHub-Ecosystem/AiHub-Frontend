import { describe, expect, it } from "vitest";

import {
  describeSessionFailure,
  expiryWarningDelay,
  parseAttemptResult,
  parseAttemptSummary,
  parseErrorPayload,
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
    expect(readEmbedOptions("?e=abc&parent=https%3A%2F%2Fhost.test", "").sessionMode).toBe(
      false
    );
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
    expect(readEmbedOptions("?parent=https%3A%2F%2Fhost.test%2Fpath", "").parentOrigin).toBeNull();
    expect(readEmbedOptions("?parent=not a url", "").parentOrigin).toBeNull();
    expect(readEmbedOptions("", "").parentOrigin).toBeNull();
  });

  it("accepts an exercise id only in UUID form", () => {
    expect(
      readEmbedOptions("?e=123E4567-E89B-52D3-A456-426614174000", "").exerciseId
    ).toBe("123e4567-e89b-52d3-a456-426614174000");
    expect(readEmbedOptions("?e=../../etc/passwd", "").exerciseId).toBeNull();
    expect(readEmbedOptions("", "").exerciseId).toBeNull();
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
    expect(parsed.view.expiresAt?.toISOString()).toBe("2026-12-26T12:00:00.000Z");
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
          meta: { ...exerciseBody.data.exercise.meta, type: "short_writing" },
        },
      },
    });
    expect(parsed.status).toBe("unsupported_type");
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

  it("reads an attempt summary and refuses one without a score", () => {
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
    expect(parseAttemptSummary({ ...summary, score: { correct_count: -1, total: 5 } })).toBeNull();
    expect(parseAttemptSummary({ ...summary, status: "pending" })).toBeNull();
    expect(parseAttemptSummary({ ...summary, score: undefined })).toBeNull();
  });

  it("reads a submit result only with its exercise id", () => {
    const attempt = {
      attempt_id: "a1",
      completed_at: null,
      server_receipt_time: "2026-12-26T00:00:01Z",
      status: "verified",
      score: { correct_count: 1, total: 1 },
    };
    expect(parseAttemptResult({ ...attempt, exercise_id: "e1" })).toMatchObject({
      exercise_id: "e1",
      attempt_id: "a1",
    });
    expect(parseAttemptResult(attempt)).toBeNull();
  });

  it("reads the error envelope and nothing else", () => {
    expect(
      parseErrorPayload({
        error: { code: "RATE_LIMITED", message: "slow", request_id: "r", retryable: true },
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
    const described = describeSessionFailure(http(401, { code: "SESSION_ENDED", retryable: false }));
    expect(described.retryable).toBe(false);
    expect(described.text).toMatch(/reopen the exercise/i);
    expect(described.text).not.toMatch(/SESSION_ENDED/);
  });

  it("reports a 429 in minutes, and hours when the wait is long", () => {
    const minutes = describeSessionFailure(http(429, { code: "R", retryable: true, retry_after_ms: 90_000 }));
    expect(minutes.text).toContain("2 minutes");
    const hours = describeSessionFailure(http(429, { code: "R", retryable: true, retry_after_ms: 86_400_000 }));
    expect(hours.text).toContain("24 hours");
  });

  it("falls back to the Retry-After header in seconds", () => {
    const described = describeSessionFailure(http(429, { code: "R", retryable: true }, 300));
    expect(described.text).toContain("5 minutes");
    const without = describeSessionFailure(http(429, { code: "R", retryable: true }));
    expect(without.retryable).toBe(true);
    expect(without.text).toMatch(/shortly/);
  });

  it("lets a network failure, a timeout and an unreadable body retry", () => {
    const described = describeSessionFailure({ kind: "network" });
    expect(described.retryable).toBe(true);
    expect(described.text).toMatch(/connection/i);
  });

  it("follows error.retryable for any other status", () => {
    expect(describeSessionFailure(http(500, { code: "X", retryable: true })).retryable).toBe(true);
    expect(describeSessionFailure(http(400, { code: "INVALID_REQUEST", retryable: false })).retryable).toBe(false);
  });
});

describe("expiry warning", () => {
  it("waits five minutes before the expiry, or never without one", () => {
    const now = Date.parse("2026-12-26T11:00:00.000Z");
    const expiresAt = new Date("2026-12-26T12:00:00.000Z");
    expect(expiryWarningDelay(expiresAt, now, 5 * 60 * 1000)).toBe(55 * 60 * 1000);
    expect(expiryWarningDelay(null, now, 5 * 60 * 1000)).toBeNull();
    expect(
      expiryWarningDelay(new Date("2026-12-26T11:01:00.000Z"), now, 5 * 60 * 1000)
    ).toBeNull();
  });
});
