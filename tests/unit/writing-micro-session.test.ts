import { describe, expect, it } from "vitest";

import { buildEnvelope } from "../../embed/writing-micro/src/envelope.js";
import { allowedImageSource } from "../../embed/writing-micro/src/render.js";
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
    const session = new Session(
      () => "message-id",
      {
        render: () => {},
        notice: (text) => notices.push(text),
        feedback: () => {},
        history: () => {},
      }
    );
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
