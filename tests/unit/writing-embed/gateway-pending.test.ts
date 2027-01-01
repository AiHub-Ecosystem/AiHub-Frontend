import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createLongWritingExercise,
  createOrReopenPracticeExercise,
  createStandaloneMicroExercise,
  gradePracticeQuestion,
  parseGradeQuestionBody,
  parseSubmitAttemptBody,
  PracticeBoundaryError,
  readPracticeAttemptHistory,
  reopenPracticeExercise,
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
  vi.stubEnv("AIHUB_BASE_URL", "https://api.aihubproduction.com");
  vi.stubEnv("AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET", "sandbox-secret");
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
    expect(new Headers(sent.headers).get("X-AIHUB-Client-Secret")).toBe(
      "sandbox-secret"
    );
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
  it("fails at once, without a request, when the BFF credential is missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("E2E_TESTING", "");
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "production-secret");
    vi.stubEnv("AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET", "");

    await expect(
      createLongWritingExercise(request(), session, {
        writingTask: 1,
        errorCodes: ["LR03", "GRA02"],
      })
    ).rejects.toMatchObject({ code: "AI_SERVICE_UNAVAILABLE" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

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

describe("retained standalone micro creation", () => {
  const microId = "423e4567-e89b-42d3-a456-426614174000";
  const body = {
    exerciseType: "gap_filling",
    writingTask: 1,
    errorCode: "LR03",
  };
  const response = {
    meta: {
      id: "provider-1",
      type: "gap_filling",
      exercise_id: microId,
      instruction: "Fill the gap.",
      topic: "Telecommunications",
    },
    exercise: [
      {
        questions_no: 1,
        question_text: "Mobile calls grew ___ 2010.",
        question_image: null,
        correct: "in",
        explanation: "HIDDEN",
      },
    ],
  };

  it("sends one selected micro type and returns only learner-facing fields", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { data: response })
    );
    const created = await createStandaloneMicroExercise(
      request(),
      session,
      body
    );
    const [, url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(
      "https://sandbox.aihubproduction.com/v2/ielts/writing/micro-exercises/retained"
    );
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({
      topic: "Telecommunications",
      writing_task: 1,
      error_code: "LR03",
      exercise_type: "gap_filling",
      question_type: "bar_chart",
      comments: [
        {
          quote: "Mobile calls did a dramatic growth.",
          explanation: "The collocation is 'experienced dramatic growth'.",
        },
      ],
    });
    expect(created.meta).toMatchObject({
      type: "gap_filling",
      exercise_id: microId,
    });
    expect(JSON.stringify(created)).not.toContain("HIDDEN");
    expect(session.exerciseType).toBe("gap_filling");
    expect(
      new Headers((init as RequestInit).headers).get("Idempotency-Key")
    ).toBeTruthy();
  });

  it.each([
    [
      "the provider-selected long type",
      { ...body, exerciseType: "long_writing" },
    ],
    ["an unknown type", { ...body, exerciseType: "unknown" }],
    ["a Task 2 error in Task 1", { ...body, errorCode: "TR05" }],
  ])("rejects %s without dispatch", async (_label, invalid) => {
    await expect(
      createStandaloneMicroExercise(request(), session, invalid)
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("replays an unfinished create on the retained route with the same key", async () => {
    fetchMock.mockImplementationOnce(async () =>
      jsonResponse(502, { error: { code: "AI_SERVICE_ERROR" } })
    );
    await expect(
      createStandaloneMicroExercise(request(), session, body)
    ).rejects.toMatchObject({ code: "AI_SERVICE_ERROR" });
    const firstKey = new Headers(fetchMock.mock.calls[0]![2]?.headers).get(
      "Idempotency-Key"
    );
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { data: response })
    );
    const replayed = await replayPendingOperations(request(), session);
    expect(replayed).toMatchObject([{ kind: "create_micro", ok: true }]);
    expect(String(fetchMock.mock.calls[1]![1])).toContain(
      "/v2/ielts/writing/micro-exercises/retained"
    );
    expect(
      new Headers(fetchMock.mock.calls[1]![2]?.headers).get("Idempotency-Key")
    ).toBe(firstKey);
  });

  it("reopens through the dedicated reader after the session reader returns 404", async () => {
    fetchMock.mockImplementation(async (_headers, input) => {
      const url = String(input);
      if (url.endsWith(`/micro-exercises/${microId}`))
        return jsonResponse(200, { data: response });
      if (url.includes(`/practice-exercises/${microId}/attempts`))
        return jsonResponse(200, {
          data: { attempts: [], next_cursor: null },
        });
      return jsonResponse(404, { error: { code: "NOT_FOUND" } });
    });
    const reopened = await reopenPracticeExercise(request(), session, microId);
    expect(reopened.exercise.meta).toMatchObject({
      type: "gap_filling",
      exercise_id: microId,
    });
    expect(fetchMock.mock.calls.map(([, url]) => String(url))).toEqual([
      `https://sandbox.aihubproduction.com/v2/ielts/writing/practice-exercises/${microId}`,
      `https://sandbox.aihubproduction.com/v2/ielts/writing/micro-exercises/${microId}`,
      `https://sandbox.aihubproduction.com/v2/ielts/writing/practice-exercises/${microId}/attempts?limit=200`,
    ]);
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

describe("standalone Long Writing", () => {
  const longId = "323e4567-e89b-42d3-a456-426614174000";
  const chart = "https://s3.wispace.app/ielts-task1/ca95bd4ab522946d";
  const stored = (image: string | null) => ({
    meta: { type: "long_writing", exercise_id: longId, future_field: "HIDDEN" },
    exercise: [
      {
        questions_no: 1,
        question_text: "Write.",
        question_image: image,
        explanation: "HIDDEN",
        hint: ["One idea."],
        correct: { sample_answer: "HIDDEN", ai_grading_rubric: "HIDDEN" },
      },
    ],
  });
  const body = { writingTask: 1, errorCodes: ["GRA02", "LR03"] };
  const sentKey = (call: number) =>
    (
      (fetchMock.mock.calls[call]![2] as RequestInit).headers as Record<
        string,
        string
      >
    )["Idempotency-Key"];

  it("creates without a session and returns only the display projection", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { data: stored(chart) })
    );
    const created = await createLongWritingExercise(request(), session, body);
    const [, url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(
      "https://sandbox.aihubproduction.com/v2/ielts/writing/long-writing-exercises"
    );
    const sent = JSON.parse(String((init as RequestInit).body));
    expect(Object.keys(sent).sort()).toEqual([
      "errors",
      "topic",
      "writing_task",
    ]);
    expect(sent.errors).toMatchObject([
      { error_code: "LR03", image_url: chart },
      { error_code: "GRA02", image_url: chart },
    ]);
    expect(JSON.stringify(created)).not.toContain("HIDDEN");
    expect(created.exercise[0]!.question_image).toBe(
      `/app/api/demo/writing-practice/exercises/${longId}/images/1`
    );
    expect(session).toMatchObject({
      exerciseId: longId,
      exerciseType: "long_writing",
    });
    expect(session.images.get(1)).toBe(chart);
  });

  it("does not relay an image from any other host", async () => {
    const foreign = "https://169.254.169.254/latest/meta-data";
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { data: stored(foreign) })
    );
    await createLongWritingExercise(request(), session, body);
    expect(session.images.size).toBe(0);
  });

  it("keeps the key of an unfinished create and takes a new one afterwards", async () => {
    fetchMock.mockImplementationOnce(async () =>
      jsonResponse(502, { error: { code: "AI_SERVICE_ERROR" } })
    );
    await expect(
      createLongWritingExercise(request(), session, body)
    ).rejects.toMatchObject({ code: "AI_SERVICE_ERROR" });
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { data: stored(null) })
    );
    // The same choice in another order is the same request.
    await createLongWritingExercise(request(), session, {
      ...body,
      errorCodes: ["LR03", "GRA02"],
    });
    expect(sentKey(1)).toBe(sentKey(0));
    await createLongWritingExercise(request(), session, body);
    expect(sentKey(2)).not.toBe(sentKey(1));
  });

  it("replays an unfinished create after a reload with its own route and key", async () => {
    fetchMock.mockImplementationOnce(async () =>
      jsonResponse(502, { error: { code: "AI_SERVICE_ERROR" } })
    );
    await createLongWritingExercise(request(), session, body).catch(() => {});
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { data: stored(null) })
    );
    const replayed = await replayPendingOperations(request(), session);
    expect(replayed).toMatchObject([{ kind: "create_long", ok: true }]);
    expect(String(fetchMock.mock.calls[1]![1])).toContain(
      "/v2/ielts/writing/long-writing-exercises"
    );
    expect(sentKey(1)).toBe(sentKey(0));
    expect(session.exerciseId).toBe(longId);
  });

  it.each([
    ["one error", { writingTask: 2, errorCodes: ["CC03"] }],
    ["a repeated error", { writingTask: 2, errorCodes: ["CC03", "CC03"] }],
    ["an unpublished error", { writingTask: 2, errorCodes: ["CC03", "ZZ99"] }],
    [
      "a Task 2 error in Task 1",
      { writingTask: 1, errorCodes: ["TR05", "LR03"] },
    ],
    ["no task", { errorCodes: ["CC03", "GRA02"] }],
  ])("refuses %s before any dispatch", async (_label, input) => {
    await expect(
      createLongWritingExercise(request(), session, input)
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("raises the grade limit for Long Writing only", () => {
    const answer = (length: number) => ({
      questionNo: 1,
      userAnswer: "x".repeat(length),
      idempotencyKey: "k",
    });
    const parse = (length: number, type: string) =>
      parseGradeQuestionBody(answer(length), longId, type);
    expect(parse(4000, "long_writing").userAnswer).toHaveLength(4000);
    expect(() => parse(4001, "long_writing")).toThrow(PracticeBoundaryError);
    expect(() => parse(1501, "short_writing")).toThrow(PracticeBoundaryError);
  });

  it("reopens by id, and a failed reopen keeps the current exercise", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(404, { error: { code: "NOT_FOUND" } })
    );
    await expect(
      reopenPracticeExercise(request(), session, longId)
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(session.exerciseId).toBe(exerciseId);
    await expect(
      reopenPracticeExercise(request(), session, "../../admin")
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });

    fetchMock.mockImplementation(async (_headers, url) =>
      jsonResponse(200, {
        data: String(url).includes("/attempts")
          ? { attempts: [{ attempt_id: "a1" }], next_cursor: null }
          : stored(null),
      })
    );
    const reopened = await reopenPracticeExercise(request(), session, longId);
    expect(reopened.attempts).toEqual([{ attempt_id: "a1" }]);
    expect(session.exerciseId).toBe(longId);
  });
});
