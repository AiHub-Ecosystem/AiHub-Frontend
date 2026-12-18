import { afterEach, describe, expect, it } from "vitest";

import {
  listPending,
  openPracticeSession,
  practiceCookie,
  reservePending,
  resetPracticeSessions,
  settlePending,
  WRITING_PRACTICE_COOKIE,
} from "@/lib/writing-practice-store";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requestWithCookie(cookie?: string) {
  return new Request("http://localhost/app/api/demo/writing-practice/session", {
    headers: cookie === undefined ? {} : { cookie },
  });
}

afterEach(() => resetPracticeSessions());

describe("the practice session", () => {
  it("mints a UUIDv4 server-side and identifies it with an HttpOnly token", () => {
    const first = openPracticeSession(requestWithCookie());
    expect(first.isNew).toBe(true);
    expect(first.session.sessionId).toMatch(UUID);
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(practiceCookie(first.token)).toContain(
      `${WRITING_PRACTICE_COOKIE}=${first.token}; Path=/app; HttpOnly; Secure; SameSite=Strict`
    );

    const resumed = openPracticeSession(
      requestWithCookie(`${WRITING_PRACTICE_COOKIE}=${first.token}`)
    );
    expect(resumed.isNew).toBe(false);
    expect(resumed.session.sessionId).toBe(first.session.sessionId);
  });

  it("never adopts a browser-supplied session UUID", () => {
    const chosen = "11111111-1111-4111-8111-111111111111";
    const opened = openPracticeSession(
      requestWithCookie(
        `writing-session=${chosen}; ${WRITING_PRACTICE_COOKIE}=not-a-real-token`
      )
    );
    expect(opened.isNew).toBe(true);
    expect(opened.session.sessionId).not.toBe(chosen);
  });
});

describe("pending operations", () => {
  it("keeps the first key for a slot and ignores a later one", () => {
    const { session } = openPracticeSession(requestWithCookie());
    const first = reservePending(session, {
      kind: "attempt",
      slot: "attempt:exercise:key-1",
      key: "key-1",
      exerciseId: "exercise",
      body: { answers: { "1": "a" } },
    });
    const again = reservePending(session, {
      kind: "attempt",
      slot: "attempt:exercise:key-1",
      key: "key-2",
      exerciseId: "exercise",
      body: { answers: { "1": "b" } },
    });
    expect(again).toBe(first);
    expect(again.key).toBe("key-1");
  });

  it("lists an unsettled operation for replay and drops it once settled", () => {
    const { session } = openPracticeSession(requestWithCookie());
    reservePending(session, {
      kind: "grade",
      slot: "grade:exercise:1:key-1",
      key: "key-1",
      exerciseId: "exercise",
      body: { question_no: 1, user_answer: "a" },
    });
    expect(listPending(session)).toHaveLength(1);
    expect(listPending(session)[0]!.result).toBeNull();

    settlePending(session, "grade:exercise:1:key-1", { score: 8 });
    expect(listPending(session)[0]!.result).toEqual({ score: 8 });
  });
});
