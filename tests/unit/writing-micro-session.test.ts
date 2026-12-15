import { describe, expect, it } from "vitest";

import { buildEnvelope } from "../../embed/writing-micro/src/envelope.js";
import { allowedImageSource } from "../../embed/writing-micro/src/render.js";
import {
  Session,
  type SessionView,
} from "../../embed/writing-micro/src/session.js";
import type { Snapshot } from "../../embed/writing-micro/src/types.js";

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
      { render: () => {}, notice: (text) => notices.push(text) }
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
      { render: () => {}, notice: () => {} }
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
