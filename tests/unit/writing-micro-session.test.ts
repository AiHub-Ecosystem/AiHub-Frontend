import { describe, expect, it } from "vitest";

import { buildEnvelope } from "../../embed/writing-micro/src/envelope.js";
import { allowedImageSource } from "../../embed/writing-micro/src/render.js";
import {
  describeAttemptOutcome,
  extractAttemptOutcome,
  normalizeStoredAttempt,
  type AttemptOutcome,
} from "../../embed/writing-micro/src/outcome.js";
import {
  Session,
  type SessionView,
} from "../../embed/writing-micro/src/session.js";
import type {
  AttemptSummary,
  Snapshot,
} from "../../embed/writing-micro/src/types.js";

const snapshot = (instruction: string): Snapshot => ({
  meta: { type: "multiple_choice_single", instruction },
  exercise: [
    {
      questions_no: 1,
      question_text: "Pick one.",
      options: { A: "one", B: "two", C: "three", D: "four" },
    },
  ],
});

function setup() {
  const rendered: string[] = [];
  const notices: string[] = [];
  const sent: string[] = [];
  const view: SessionView = {
    render: (value) => rendered.push(String(value.meta.instruction)),
    notice: (text) => notices.push(text),
    feedback: () => {},
    history: () => {},
  };
  const session = new Session((type) => {
    sent.push(type);
    return "message-id";
  }, view);
  return { session, rendered, notices, sent };
}

describe("revision handling", () => {
  it("does not raise the revision for an invalid init or a later result", () => {
    const { session, rendered, notices } = setup();
    session.accept("init", 5, { data: { meta: { type: "nope" } } });
    session.accept("grade.result", 6, { score: 9 });
    session.accept("error", 7, { code: "X", retryable: false });
    expect(session.currentRevision).toBe(0);
    expect(rendered).toEqual([]);
    expect(notices).toEqual([]);

    session.accept("init", 1, { data: snapshot("First") });
    expect(session.currentRevision).toBe(1);
    expect(rendered).toEqual(["First"]);
  });

  it("drops an init older than the current revision", () => {
    const { session, rendered } = setup();
    session.accept("init", 2, { data: snapshot("Second") });
    session.accept("init", 1, { data: snapshot("First") });
    expect(rendered).toEqual(["Second"]);
    expect(session.currentRevision).toBe(2);
  });
});

describe("outbound 256 KiB cap", () => {
  it("refuses to build an envelope over the cap", () => {
    expect(
      buildEnvelope(
        "attempt.submit.request",
        { blob: "x".repeat(300 * 1024) },
        1
      )
    ).toBeNull();
    expect(buildEnvelope("ready", {}, 0)).not.toBeNull();
  });

  it("tells the learner instead of sending an oversize answer", () => {
    const { session, notices, sent } = setup();
    session.accept("init", 1, { data: snapshot("Big") });
    session.tooLarge();
    expect(notices).toContain(
      "This answer is too large to send. Shorten it and retry."
    );
    expect(sent).toEqual([]);
  });
});

describe("cleared short_writing answer", () => {
  const writing: Snapshot = {
    meta: { type: "short_writing", instruction: "Write." },
    exercise: [
      { questions_no: 1, question_text: "Write." },
      { questions_no: 2, question_text: "Write again." },
    ],
  };

  it("drops text typed then deleted, and refuses to grade it", () => {
    const notices: string[] = [];
    const payloads: Record<string, unknown>[] = [];
    const session = new Session(
      (type, payload) => {
        payloads.push({ type, ...payload });
        return "message-id";
      },
      {
        render: () => {},
        notice: (text) => notices.push(text),
        feedback: () => {},
        history: () => {},
      }
    );
    session.accept("init", 1, { data: writing });
    session.answer(1, "Draft");
    session.answer(1, "   ");
    session.answer(2, "Kept");
    session.grade(1);
    session.submit();
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).toMatchObject({ answers: { "2": "Kept" } });
    expect(notices).toContain("Write an answer for question 1 first.");
  });

  it("still submits text once it has content", () => {
    const { session, sent } = setup();
    session.accept("init", 1, { data: writing });
    session.answer(1, "  Draft  ");
    session.submit();
    expect(sent).toEqual(["attempt.submit.request"]);
  });
});

describe("blank gap_filling answer", () => {
  const gap: Snapshot = {
    meta: { type: "gap_filling", instruction: "Fill." },
    exercise: [{ questions_no: 1, question_text: "Fill." }],
  };

  it("is answered, so it is submitted and can be graded", () => {
    const payloads: Record<string, unknown>[] = [];
    const session = new Session(
      (type, payload) => {
        payloads.push({ type, ...payload });
        return "message-id";
      },
      {
        render: () => {},
        notice: () => {},
        feedback: () => {},
        history: () => {},
      }
    );
    session.accept("init", 1, { data: gap });
    session.answer(1, "");
    session.grade(1);
    session.submit();
    expect(payloads).toHaveLength(2);
    expect(payloads[0]).toMatchObject({ user_answer: "" });
    expect(payloads[1]).toMatchObject({ answers: { "1": "" } });
  });
});

describe("question images", () => {
  const base = "https://embed.example/writing-micro/v1/";

  it("accepts data: images and same-origin relative paths", () => {
    expect(allowedImageSource("data:image/png;base64,AA", base)).toBe(
      "data:image/png;base64,AA"
    );
    expect(allowedImageSource("./chart.png", base)).toBe("./chart.png");
    expect(allowedImageSource("/chart.png", base)).toBe("/chart.png");
    expect(allowedImageSource("https://embed.example/x.png", base)).toBe(
      "https://embed.example/x.png"
    );
  });

  it("rejects protocol-relative and remote URLs", () => {
    expect(allowedImageSource("//evil.com/x.png", base)).toBeNull();
    expect(allowedImageSource("https://evil.com/x.png", base)).toBeNull();
    expect(allowedImageSource("javascript:alert(1)", base)).toBeNull();
    expect(allowedImageSource("", base)).toBeNull();
    expect(allowedImageSource(undefined, base)).toBeNull();
  });

  it("rejects the backslash and tab bypasses of the old prefix check", () => {
    // The URL parser normalises "\" to "/" and strips tabs, so both of these
    // resolve to //evil.com and would have loaded a foreign image.
    expect(allowedImageSource("/\\evil.com/x.png", base)).toBeNull();
    expect(allowedImageSource("/\t/evil.com/x.png", base)).toBeNull();
  });
});

describe("standalone Long Writing", () => {
  const exerciseId = "323e4567-e89b-42d3-a456-426614174000";
  const attempt = {
    attempt_id: "a1",
    status: "unverified",
    aggregate: null,
    server_receipt_time: "2026-12-18T00:00:00Z",
  };
  const init = {
    variant: "standalone",
    exercise_id: exerciseId,
    meta: { type: "long_writing", instruction: "Write." },
    exercise: [
      { questions_no: 1, question_text: "One." },
      { questions_no: 2, question_text: "Two." },
    ],
    attempts: [attempt],
  };

  function open(payload: Record<string, unknown> = init) {
    const histories: (readonly AttemptSummary[] | null)[] = [];
    const sent: Record<string, unknown>[] = [];
    const session = new Session(
      (type, body) => {
        sent.push({ type, ...body });
        return `message-${sent.length}`;
      },
      {
        render: () => {},
        notice: () => {},
        feedback: () => {},
        history: (attempts) => histories.push(attempts),
      }
    );
    session.accept("init", 1, payload);
    return { session, histories, sent };
  }

  it("shows the history without the stored answers, and adds a new attempt", () => {
    const { session, histories, sent } = open({
      ...init,
      attempts: [{ ...attempt, answers: { "1": "Private essay" } }],
    });
    expect(histories).toEqual([[attempt]]);
    session.answer(1, "x".repeat(4000));
    session.submit();
    expect(sent[0]).toMatchObject({
      type: "attempt.submit.request",
      exercise_id: exerciseId,
    });
    const stored = { attempt_id: "a2", status: "verified", aggregate: 8.5 };
    session.accept("attempt.submit.result", 1, stored, "message-1");
    expect(histories.at(-1)).toEqual([stored, attempt]);
  });

  it("limits an answer to 4,000 characters", () => {
    const { session, sent } = open();
    session.answer(1, "x".repeat(4001));
    session.grade(1);
    session.submit();
    expect(sent).toEqual([]);
  });

  it.each([
    ["no variant", { variant: undefined }],
    ["an unknown variant", { variant: "other" }],
    ["no exercise id", { exercise_id: undefined }],
    ["a malformed history", { attempts: [{ status: "verified" }] }],
    ["a history that is not a list", { attempts: {} }],
    [
      "a session exercise type",
      { meta: { type: "short_writing", instruction: "Write." } },
    ],
  ])("drops an init with %s", (_label, change) => {
    const { session, histories } = open({ ...init, ...change });
    expect(session.currentRevision).toBe(0);
    expect(histories).toEqual([]);
  });

  it("reuses the key only to repeat an action whose failure was retryable", () => {
    const { session, sent } = open();
    const keyOf = (index: number) => sent[index]!["idempotency_key"];
    session.answer(1, "Draft");
    session.grade(1);
    session.accept("error", 1, { code: "X", retryable: true }, "message-1");
    session.grade(1);
    expect(keyOf(1)).toBe(keyOf(0));

    session.accept("grade.result", 1, { score: 7 }, "message-2");
    session.grade(1);
    expect(keyOf(2)).not.toBe(keyOf(0));

    session.accept("error", 1, { code: "X", retryable: true }, "message-3");
    session.answer(1, "Changed");
    session.grade(1);
    expect(keyOf(3)).not.toBe(keyOf(2));

    session.accept("error", 1, { code: "X", retryable: false }, "message-4");
    session.grade(1);
    expect(keyOf(4)).not.toBe(keyOf(3));
  });

  it("keeps a failed request's key when a double click's other request succeeds", () => {
    const { session, sent } = open();
    const keyOf = (index: number) => sent[index]!["idempotency_key"];
    session.answer(1, "Draft");
    session.grade(1);
    session.grade(1);
    expect(keyOf(1)).not.toBe(keyOf(0));

    session.accept("error", 1, { code: "X", retryable: true }, "message-2");
    session.accept("grade.result", 1, { score: 7 }, "message-1");
    session.grade(1);
    expect(keyOf(2)).toBe(keyOf(1));
    // The reused key is in flight again, so another click is a new action.
    session.grade(1);
    expect(keyOf(3)).not.toBe(keyOf(1));
  });

  it("keeps a failed request's key when the failure comes last", () => {
    const { session, sent } = open();
    session.answer(1, "Draft");
    session.grade(1);
    session.grade(1);
    session.accept("grade.result", 1, { score: 7 }, "message-1");
    session.accept("error", 1, { code: "X", retryable: true }, "message-2");
    session.grade(1);
    expect(sent[2]!["idempotency_key"]).toBe(sent[1]!["idempotency_key"]);
  });
});

describe("relay error text", () => {
  it("shows the code and the retry advice when the host sends a message", () => {
    // lib/writing-practice-relay.ts sends `message` too, so the relay mode
    // must keep `Error: <code>` and its retry advice.
    const notices: string[] = [];
    const session = new Session(() => "message-id", {
      render: () => {},
      notice: (text) => notices.push(text),
      feedback: () => {},
      history: () => {},
    });
    session.accept("init", 1, { data: snapshot("Relay") });
    session.answer(1, "A");
    session.grade(1);
    session.accept(
      "error",
      1,
      {
        code: "AI_SERVICE_TIMEOUT",
        message: "The provider took too long.",
        retryable: true,
        retry_after_ms: 500,
      },
      "message-1"
    );
    expect(notices).toContain(
      "Error: AI_SERVICE_TIMEOUT You can try again. Wait 1s before retrying."
    );
  });
});

describe("submitted results and retry", () => {
  const writing: Snapshot = {
    meta: { type: "short_writing", instruction: "Write." },
    exercise: [{ questions_no: 1, question_text: "Write one sentence." }],
  };

  function setupWithOutcomes() {
    const outcomes: AttemptOutcome[] = [];
    const notices: string[] = [];
    const rendered: number[] = [];
    const histories: (readonly AttemptSummary[] | null)[] = [];
    const sent: Array<Record<string, unknown>> = [];
    const session = new Session(
      (type, payload) => {
        sent.push({ type, ...payload });
        return `msg-${sent.length}`;
      },
      {
        render: () => rendered.push(rendered.length + 1),
        notice: (text) => notices.push(text),
        feedback: () => {},
        submitted: (outcome) => outcomes.push(outcome),
        history: (attempts) => histories.push(attempts),
      }
    );
    return { session, outcomes, notices, rendered, histories, sent };
  }

  it("reports verified objective counts, writing aggregates, and unverified status without inventing a score", () => {
    const objective = setupWithOutcomes();
    objective.session.accept("init", 1, { data: snapshot("Obj") });
    objective.session.answer(1, "A");
    objective.session.submit();
    const objNoticeCount = objective.notices.length;
    objective.session.accept(
      "attempt.submit.result",
      1,
      {
        attempt_id: "a1",
        status: "verified",
        correct_count: 1,
        total: 2,
        explanation: "Never expose",
      },
      "msg-1"
    );
    expect(objective.outcomes).toEqual([
      { kind: "objective", correctCount: 1, total: 2, status: "verified" },
    ]);
    // Views that implement `submitted` render the result card directly, so no
    // duplicate plain notice is emitted on top of it.
    expect(objective.notices).toHaveLength(objNoticeCount);

    const essay = setupWithOutcomes();
    essay.session.open(writing, "ex-1", []);
    essay.session.answer(1, "Answer");
    essay.session.submit();
    const essayNoticeCount = essay.notices.length;
    essay.session.accept(
      "attempt.submit.result",
      0,
      {
        attempt_id: "a2",
        status: "verified",
        score: { aggregate: 8.5 },
        sample_answer: "Never expose",
      },
      "msg-1"
    );
    expect(essay.outcomes).toEqual([
      { kind: "writing", aggregate: 8.5, status: "verified" },
    ]);
    expect(essay.notices).toHaveLength(essayNoticeCount);

    const unverified = setupWithOutcomes();
    unverified.session.open(writing, "ex-1", []);
    unverified.session.answer(1, "Draft");
    unverified.session.submit();
    const unverifiedNoticeCount = unverified.notices.length;
    unverified.session.accept(
      "attempt.submit.result",
      0,
      {
        attempt_id: "a3",
        status: "unverified",
        score: { aggregate: 9 },
        correct_count: 1,
        total: 1,
      },
      "msg-1"
    );
    expect(unverified.outcomes).toEqual([
      { kind: "status", status: "unverified" },
    ]);
    expect(unverified.notices).toHaveLength(unverifiedNoticeCount);

    const nullScore = setupWithOutcomes();
    nullScore.session.open(writing, "ex-1", []);
    nullScore.session.answer(1, "Draft");
    nullScore.session.submit();
    const nullNoticeCount = nullScore.notices.length;
    nullScore.session.accept(
      "attempt.submit.result",
      0,
      {
        attempt_id: "a4",
        status: "unverified",
        score: null,
      },
      "msg-1"
    );
    expect(nullScore.outcomes).toEqual([
      { kind: "status", status: "unverified", notGraded: true },
    ]);
    expect(nullScore.notices).toHaveLength(nullNoticeCount);

    // Fallback views without `submitted` still receive the plain status text.
    const fallback = setup();
    fallback.session.accept("init", 1, { data: snapshot("Fallback") });
    fallback.session.answer(1, "A");
    fallback.session.submit();
    fallback.session.accept(
      "attempt.submit.result",
      1,
      { attempt_id: "a5", status: "verified", correct_count: 1, total: 1 },
      "message-id"
    );
    expect(fallback.notices.at(-1)).toBe("1/1 correct · Status: verified");
  });

  it("locks edits, grading and submits until retry, then clears state and sends a new key", () => {
    const { session, rendered, histories, sent, notices } = setupWithOutcomes();
    session.open(writing, "ex-1", []);
    session.answer(1, "First answer");
    session.submit();
    const firstKey = sent[0]!["idempotency_key"];
    session.accept(
      "attempt.submit.result",
      0,
      {
        attempt_id: "a1",
        status: "verified",
        score: { aggregate: 7.5 },
      },
      "msg-1"
    );

    // Locked while submitted.
    session.answer(1, "Ignored edit");
    session.grade(1);
    session.submit();
    expect(sent).toHaveLength(1);
    expect(histories.at(-1)).toHaveLength(1);

    // Retry re-renders the same exercise with cleared answers and clears notice.
    session.retry();
    expect(rendered).toHaveLength(2);
    expect(notices.at(-1)).toBe("");
    expect(histories.at(-1)).toHaveLength(1);

    // Grading before re-entering text is refused because local answers were cleared.
    session.grade(1);
    expect(sent).toHaveLength(1);
    expect(notices.at(-1)).toBe("Write an answer for question 1 first.");

    // Submitting the exact same answer again gets a brand-new idempotency key.
    session.answer(1, "First answer");
    session.submit();
    expect(sent).toHaveLength(2);
    expect(sent[1]!["idempotency_key"]).not.toBe(firstKey);
  });

  it("refuses retry after the session closes", () => {
    const { session, rendered } = setupWithOutcomes();
    session.open(writing, "ex-1", []);
    session.answer(1, "Answer");
    session.submit();
    session.accept(
      "attempt.submit.result",
      0,
      { attempt_id: "a1", status: "unverified", score: null },
      "msg-1"
    );
    session.close();
    session.retry();
    expect(rendered).toHaveLength(1);
  });

  it("drops an in-flight grade response from before retry", () => {
    const feedbacks: string[] = [];
    const sent: Array<Record<string, unknown>> = [];
    const session = new Session(
      (type, payload) => {
        sent.push({ type, ...payload });
        return `msg-${sent.length}`;
      },
      {
        render: () => {},
        notice: () => {},
        feedback: (_q, summary, text) => feedbacks.push(`${summary}:${text}`),
        history: () => {},
      }
    );
    session.open(writing, "ex-1", []);
    session.answer(1, "Draft");
    session.grade(1); // msg-1 (in flight)
    session.submit(); // msg-2
    session.accept(
      "attempt.submit.result",
      0,
      { attempt_id: "a1", status: "unverified", score: null },
      "msg-2"
    );
    session.retry();
    session.accept(
      "grade.result",
      0,
      { question_no: 1, score: 8, comment: "Stale feedback" },
      "msg-1"
    );
    expect(feedbacks).toEqual([]);
  });

  it("formats outcome presentations once for both the card and relay fallback", () => {
    expect(
      describeAttemptOutcome({
        kind: "objective",
        correctCount: 1,
        total: 1,
        status: "verified",
      })
    ).toEqual({
      kind: "score",
      percent: 100,
      lead: "You answered ",
      accent: "1/1 question",
      trail: " correctly",
      noticeText: "1/1 correct · Status: verified",
    });

    expect(
      describeAttemptOutcome(
        { kind: "objective", correctCount: 0, total: 0, status: "verified" },
        true
      )
    ).toEqual({
      kind: "status",
      title: "You answered 0/0 questions correctly",
      meta: "Status: verified",
      noticeText: "0/0 correct",
    });

    expect(
      describeAttemptOutcome(
        { kind: "writing", aggregate: 9, status: "verified" },
        true
      )
    ).toEqual({
      kind: "score",
      percent: 90,
      lead: "Your writing scored ",
      accent: "9/10",
      trail: "",
      noticeText: "Average score: 9",
    });

    expect(
      describeAttemptOutcome({
        kind: "writing",
        aggregate: 8.5,
        status: "verified",
      })
    ).toEqual({
      kind: "score",
      percent: 85,
      lead: "Your writing scored ",
      accent: "8.5/10",
      trail: "",
      noticeText: "Status: verified · Average score: 8.5",
    });

    expect(
      describeAttemptOutcome({
        kind: "status",
        status: "unverified",
        notGraded: true,
      })
    ).toEqual({
      kind: "status",
      title: "Not fully graded yet",
      meta: "Status: unverified",
      noticeText: "Not fully graded yet",
    });

    expect(describeAttemptOutcome({ kind: "status", status: "" })).toEqual({
      kind: "status",
      title: "Attempt submitted",
      meta: null,
      noticeText: "Attempt submitted.",
    });
  });

  it("blocks edits, grading, and duplicate submits while a submit is in flight and unlocks on failure", () => {
    const events: string[] = [];
    const sent: Array<Record<string, unknown>> = [];
    const session = new Session(
      (type, payload) => {
        sent.push({ type, ...payload });
        return `msg-${sent.length}`;
      },
      {
        render: () => events.push("render"),
        notice: () => {},
        feedback: () => {},
        setSubmitting: (submitting) => events.push(`submitting:${submitting}`),
        submitted: () => events.push("submitted"),
        history: () => {},
      }
    );
    session.open(writing, "ex-1", []);
    session.answer(1, "Original draft");
    session.submit();
    expect(events).toEqual(["render", "submitting:true"]);

    // Edits, grades, and duplicate Submit clicks are all ignored while pending.
    session.answer(1, "Edited during submit");
    session.grade(1);
    session.submit();
    expect(sent).toHaveLength(1);
    expect(sent[0]!["answers"]).toEqual({ "1": "Original draft" });
    expect(events).toEqual(["render", "submitting:true"]);

    // Retryable failure restores editability while keeping the retry key for
    // unchanged answers; editing yields a new key.
    session.accept("error", 0, { code: "TEMPORARY", retryable: true }, "msg-1");
    expect(events).toEqual(["render", "submitting:true", "submitting:false"]);

    session.submit();
    expect(sent).toHaveLength(2);
    expect(sent[1]!["idempotency_key"]).toBe(sent[0]!["idempotency_key"]);
    expect(sent[1]!["answers"]).toEqual({ "1": "Original draft" });

    // Non-retryable failure also unlocks so the learner can correct the answer.
    session.accept(
      "error",
      0,
      { code: "BAD_REQUEST", retryable: false },
      "msg-2"
    );
    expect(events).toEqual([
      "render",
      "submitting:true",
      "submitting:false",
      "submitting:true",
      "submitting:false",
    ]);

    session.answer(1, "Corrected draft");
    session.submit();
    expect(sent).toHaveLength(3);
    expect(sent[2]!["idempotency_key"]).not.toBe(sent[1]!["idempotency_key"]);
    expect(sent[2]!["answers"]).toEqual({ "1": "Corrected draft" });

    // Success transitions directly from pending to submitted without unlocking.
    session.accept(
      "attempt.submit.result",
      0,
      { attempt_id: "a1", status: "verified", score: { aggregate: 8 } },
      "msg-3"
    );
    expect(events.slice(-2)).toEqual(["submitting:true", "submitted"]);
  });

  it("rejects impossible objective counts and cross-type score shapes for outcomes and history", () => {
    expect(
      extractAttemptOutcome(
        { status: "verified", correct_count: 3, total: 2 },
        "multiple_choice_single",
        false
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      extractAttemptOutcome(
        { status: "verified", score: { correct_count: 3, total: 2 } },
        "multiple_choice_single",
        true
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      extractAttemptOutcome(
        { status: "verified", aggregate: 8.5 },
        "multiple_choice_single",
        false
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      extractAttemptOutcome(
        { status: "verified", score: { aggregate: 8.5 } },
        "gap_filling",
        true
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      extractAttemptOutcome(
        { status: "verified", correct_count: 2, total: 2 },
        "short_writing",
        false
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      extractAttemptOutcome(
        { status: "verified", score: { correct_count: 2, total: 2 } },
        "long_writing",
        true
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      extractAttemptOutcome(
        { status: "verified", aggregate: 10.5 },
        "long_writing",
        false
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      extractAttemptOutcome(
        { status: "verified", score: { aggregate: 0.9 } },
        "short_writing",
        true
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      extractAttemptOutcome(
        { status: "verified", score: { aggregate: 7.25 } },
        "short_writing",
        true
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      extractAttemptOutcome(
        { status: "verified", score: null },
        "multiple_choice_single",
        true
      )
    ).toEqual({ kind: "status", status: "verified" });

    expect(
      normalizeStoredAttempt(
        {
          attempt_id: "h1",
          status: "verified",
          score: { correct_count: 3, total: 2 },
        },
        "multiple_choice_single",
        true
      )?.score
    ).toBeUndefined();

    expect(
      normalizeStoredAttempt(
        {
          attempt_id: "h2",
          status: "verified",
          aggregate: 8.5,
          score: { aggregate: 8.5 },
        },
        "multiple_choice_single",
        true
      )
    ).toMatchObject({ attempt_id: "h2", status: "verified", aggregate: null });

    expect(
      normalizeStoredAttempt(
        {
          attempt_id: "h3",
          status: "verified",
          score: { correct_count: 1, total: 1 },
        },
        "long_writing",
        true
      )?.score
    ).toBeUndefined();
  });
});
