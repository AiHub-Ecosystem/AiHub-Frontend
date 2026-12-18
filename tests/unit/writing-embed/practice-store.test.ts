import { afterEach, describe, expect, it } from "vitest";

import {
  listPending,
  openPracticeSession,
  practiceCookie,
  prune,
  reservePending,
  resetPracticeSessions,
  settlePending,
  WRITING_PRACTICE_COOKIE,
} from "@/lib/writing-practice-store";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const identity = "00000000-0000-4000-8000-000000000001";

function requestWithCookie(cookie?: string) {
  return new Request("http://localhost/app/api/demo/writing-practice/session", {
    headers: cookie === undefined ? {} : { cookie },
  });
}

function requestWith(
  cookie: string | undefined,
  headers: Record<string, string>
) {
  return new Request("http://localhost/app/api/demo/writing-practice/session", {
    headers: { ...(cookie === undefined ? {} : { cookie }), ...headers },
  });
}

afterEach(() => resetPracticeSessions());

describe("the practice session", () => {
  it("mints a UUIDv4 server-side and identifies it with an HttpOnly token", () => {
    const first = openPracticeSession(requestWithCookie(), identity);
    expect(first.isNew).toBe(true);
    expect(first.session.sessionId).toMatch(UUID);
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(practiceCookie(first.token)).toContain(
      `${WRITING_PRACTICE_COOKIE}=${first.token}; Path=/app; HttpOnly; Secure; SameSite=Strict`
    );

    const resumed = openPracticeSession(
      requestWithCookie(`${WRITING_PRACTICE_COOKIE}=${first.token}`),
      identity
    );
    expect(resumed.isNew).toBe(false);
    expect(resumed.session.sessionId).toBe(first.session.sessionId);
  });

  it("gives another identity a fresh session, never the stored results", () => {
    const first = openPracticeSession(requestWithCookie(), identity);
    first.session.exerciseId = "123e4567-e89b-42d3-a456-426614174000";
    const other = openPracticeSession(
      requestWithCookie(`${WRITING_PRACTICE_COOKIE}=${first.token}`),
      "00000000-0000-4000-8000-000000000002"
    );
    expect(other.isNew).toBe(true);
    expect(other.session.sessionId).not.toBe(first.session.sessionId);
    expect(other.session.exerciseId).toBeNull();
  });

  it("never adopts a browser-supplied session UUID", () => {
    const chosen = "11111111-1111-4111-8111-111111111111";
    const opened = openPracticeSession(
      requestWithCookie(
        `writing-session=${chosen}; ${WRITING_PRACTICE_COOKIE}=not-a-real-token`
      ),
      identity
    );
    expect(opened.isNew).toBe(true);
    expect(opened.session.sessionId).not.toBe(chosen);
  });

  it("resumes only for the same key and environment", () => {
    const key = { "x-demo-api-key": "aihub_sandbox_key_1" };
    const first = openPracticeSession(requestWith(undefined, key), identity);
    const cookie = `${WRITING_PRACTICE_COOKIE}=${first.token}`;
    const resume = (headers: Record<string, string>) =>
      openPracticeSession(requestWith(cookie, headers), identity);

    expect(resume(key).session.sessionId).toBe(first.session.sessionId);
    expect(
      resume({ "x-demo-api-key": "aihub_sandbox_key_2" }).session.sessionId
    ).not.toBe(first.session.sessionId);
    expect(
      resume({
        ...key,
        "x-demo-environment": "production",
      }).session.sessionId
    ).not.toBe(first.session.sessionId);
  });
});

describe("pruning sessions", () => {
  const resume = (token: string) =>
    openPracticeSession(
      requestWithCookie(`${WRITING_PRACTICE_COOKIE}=${token}`),
      identity
    ).isNew;

  it("drops an idle session after the TTL and keeps a recently used one", () => {
    const idle = openPracticeSession(requestWithCookie(), identity);
    const active = openPracticeSession(requestWithCookie(), identity);
    idle.session.lastUsedAt = Date.now() - 31 * 60 * 1000;
    prune(Date.now());
    expect(resume(idle.token)).toBe(true);
    expect(resume(active.token)).toBe(false);
  });

  it("keeps exactly the cap of sessions, evicting the least recently used", () => {
    const opened = Array.from({ length: 1_001 }, () =>
      openPracticeSession(requestWithCookie(), identity)
    );
    const now = Date.now();
    opened.forEach((item, index) => {
      item.session.lastUsedAt = now - (1_001 - index) * 1_000;
    });
    prune(now);
    // Checked alive first: resuming an evicted token would create a new
    // session and change the map for the assertions after it.
    expect(resume(opened[1]!.token)).toBe(false);
    expect(resume(opened[1_000]!.token)).toBe(false);
    expect(resume(opened[0]!.token)).toBe(true);
  });

  it("evicts nothing at exactly the cap", () => {
    const opened = Array.from({ length: 1_000 }, () =>
      openPracticeSession(requestWithCookie(), identity)
    );
    const now = Date.now();
    for (const item of opened) item.session.lastUsedAt = now - 60_000;
    prune(now);
    expect(resume(opened[0]!.token)).toBe(false);
  });
});

describe("pending operations", () => {
  it("keeps the first key for a slot and ignores a later one", () => {
    const { session } = openPracticeSession(requestWithCookie(), identity);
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
    const { session } = openPracticeSession(requestWithCookie(), identity);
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
