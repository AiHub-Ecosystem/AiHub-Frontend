import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createOrReopenPracticeExercise,
  gradePracticeQuestion,
  parseGradeQuestionBody,
  parseSubmitAttemptBody,
  PracticeBoundaryError,
  readPracticeAttemptHistory,
  replayPendingOperations,
  submitPracticeAttempt,
} from "@/lib/writing-practice-gateway";
import {
  listPending,
  openPracticeSession,
  resetPracticeSessions,
  type PracticeSession,
} from "@/lib/writing-practice-store";
import { aihubFetch } from "@/lib/aihub-fetch";

vi.mock("@/lib/aihub-fetch", () => ({ aihubFetch: vi.fn() }));

const fetchMock = vi.mocked(aihubFetch);
const exerciseId = "123e4567-e89b-42d3-a456-426614174000";

function request() {
  return new Request("http://localhost/app/api/demo/writing-practice/grades", {
    method: "POST",
    headers: {
      "x-demo-api-key": "aihub_sandbox_" + "A".repeat(43),
      "x-demo-environment": "sandbox",
      "x-demo-user-identity": "00000000-0000-4000-8000-000000000001",
    },
  });
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let session: PracticeSession;

beforeEach(() => {
  vi.stubEnv("AIHUB_SANDBOX_BASE_URL", "https://sandbox.aihubproduction.com");
  session = openPracticeSession(
    request(),
    "00000000-0000-4000-8000-000000000001"
  ).session;
  session.exerciseId = exerciseId;
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetPracticeSessions();
});

describe("key persistence before dispatch", () => {
  it("reserves the grade key before calling EduAI", async () => {
    let pendingAtDispatch: string[] = [];
    fetchMock.mockImplementation(async () => {
      pendingAtDispatch = listPending(session).map((item) => item.key);
      return jsonResponse(200, {
        data: { grade_id: "g", score: 8, feedback: "Good." },
      });
    });

    await gradePracticeQuestion(request(), session, {
      exerciseId,
      questionNo: 1,
      userAnswer: "Forests matter.",
      idempotencyKey: "grade-key-1",
    });

    expect(pendingAtDispatch).toEqual(["grade-key-1"]);
    const sent = fetchMock.mock.calls[0]![2] as RequestInit;
    expect(sent.headers).toMatchObject({ "Idempotency-Key": "grade-key-1" });
  });

  it("resends the same key after a lost response and returns the replay", async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError("network down");
    });
    const body = {
      exerciseId,
      attemptKey: "attempt-key-1",
      answers: { "1": "increases" },
    };
    await expect(
      submitPracticeAttempt(request(), session, body)
    ).rejects.toMatchObject({
      code: "AI_SERVICE_UNAVAILABLE",
    });
    expect(listPending(session)[0]).toMatchObject({ key: "attempt-key-1" });

    fetchMock.mockImplementation(async () =>
      jsonResponse(200, {
        data: {
          attempt_id: "a",
          status: "verified",
          verified_score: { correct_count: 1, total: 1 },
        },
      })
    );
    const replayed = await replayPendingOperations(request(), session);
    expect(replayed).toEqual([
      {
        slot: `attempt:${exerciseId}:attempt-key-1`,
        kind: "attempt",
        ok: true,
      },
    ]);
    const retry = fetchMock.mock.calls[1]![2] as RequestInit;
    expect(retry.headers).toMatchObject({ "Idempotency-Key": "attempt-key-1" });
  });
});

describe("create retry", () => {
  it("honours Retry-After with the same key and never retries a session conflict", async () => {
    let calls = 0;
    fetchMock.mockImplementation(async () => {
      calls += 1;
      return calls === 1
        ? jsonResponse(503, {
            error: {
              code: "AI_SERVICE_UNAVAILABLE",
              retryable: true,
              retry_after_ms: 1,
            },
          })
        : jsonResponse(200, {
            data: {
              meta: { type: "gap_filling", exercise_id: exerciseId },
              exercise: [
                {
                  questions_no: 1,
                  question_text: "A ____.",
                  question_image: null,
                },
              ],
              planned_types: ["gap_filling", "reorder", "short_writing"],
            },
          });
    });
    const create = {
      exerciseIndex: 1,
      topic: "Environment",
      writingTask: 2 as const,
      criterion: "coherence_cohesion",
      errorCode: "CC03",
    };
    const data = await createOrReopenPracticeExercise(
      request(),
      session,
      create
    );
    expect(calls).toBe(2);
    const keys = fetchMock.mock.calls.map(
      ([, , init]) => (init as RequestInit).headers as Record<string, string>
    );
    expect(keys[0]!["Idempotency-Key"]).toBe(keys[1]!["Idempotency-Key"]);
    expect(data.meta).toMatchObject({ exercise_id: exerciseId });

    fetchMock.mockReset();
    fetchMock.mockImplementation(async () =>
      jsonResponse(409, {
        error: {
          code: "WRITING_SESSION_CONFLICT",
          retryable: true,
          retry_after_ms: 1,
        },
      })
    );
    await expect(
      createOrReopenPracticeExercise(request(), session, {
        ...create,
        exerciseIndex: 2,
      })
    ).rejects.toMatchObject({ code: "WRITING_SESSION_CONFLICT" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a changed create body as a new operation", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, {
        data: {
          meta: { type: "gap_filling", exercise_id: exerciseId },
          exercise: [{ questions_no: 1, question_text: "A ____." }],
          planned_types: ["gap_filling", "reorder", "short_writing"],
        },
      })
    );
    const create = {
      exerciseIndex: 1,
      topic: "Environment",
      writingTask: 2 as const,
      criterion: "coherence_cohesion",
      errorCode: "CC03",
    };
    await createOrReopenPracticeExercise(request(), session, create);
    await createOrReopenPracticeExercise(request(), session, {
      ...create,
      topic: "Transport",
    });
    // Same index, different content: a second dispatch, not a stale replay.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(listPending(session)).toHaveLength(2);
  });
});

describe("the session owns the exercise id", () => {
  const other = "223e4567-e89b-42d3-a456-426614174000";
  const grade = (supplied: string | undefined) =>
    parseGradeQuestionBody(
      {
        ...(supplied === undefined ? {} : { exerciseId: supplied }),
        questionNo: 1,
        userAnswer: "a",
        idempotencyKey: "k",
      },
      exerciseId
    );
  const submit = (supplied: string | undefined) =>
    parseSubmitAttemptBody(
      {
        ...(supplied === undefined ? {} : { exerciseId: supplied }),
        attemptKey: "k",
        answers: {},
      },
      exerciseId
    );

  it.each([
    ["grade", grade],
    ["submit", submit],
  ])("%s accepts the matching id and one omitted", (_label, parse) => {
    expect(parse(exerciseId).exerciseId).toBe(exerciseId);
    expect(parse(undefined).exerciseId).toBe(exerciseId);
  });

  it.each([
    ["grade", grade],
    ["submit", submit],
  ])("%s rejects a differing id", (_label, parse) => {
    expect(() => parse(other)).toThrow(PracticeBoundaryError);
  });
});

describe("reopen without the history route", () => {
  it("returns an empty history for a 404 so init can still be sent", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(404, { error: { code: "NOT_FOUND", retryable: false } })
    );
    await expect(
      readPracticeAttemptHistory(request(), exerciseId)
    ).resolves.toEqual({ attempts: [], next_cursor: null });

    fetchMock.mockImplementation(async () =>
      jsonResponse(503, {
        error: { code: "AI_SERVICE_UNAVAILABLE", retryable: true },
      })
    );
    await expect(
      readPracticeAttemptHistory(request(), exerciseId)
    ).rejects.toMatchObject({ code: "AI_SERVICE_UNAVAILABLE" });
  });
});
