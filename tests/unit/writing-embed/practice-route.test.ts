import { afterEach, describe, expect, it } from "vitest";

import { handlePracticeRequest } from "@/lib/writing-practice-route";
import {
  openPracticeSession,
  resetPracticeSessions,
  WRITING_PRACTICE_COOKIE,
} from "@/lib/writing-practice-store";

const identity = "00000000-0000-4000-8000-000000000001";

function request(headers: Record<string, string>) {
  return new Request("http://localhost/app/api/demo/writing-practice/session", {
    method: "POST",
    headers,
  });
}

afterEach(() => resetPracticeSessions());

describe("the practice route boundary", () => {
  it("rejects a missing user identity instead of sharing an anonymous session", async () => {
    let handled = false;
    const response = await handlePracticeRequest(
      request({}),
      async () => {
        handled = true;
      },
      "The session could not be recovered."
    );
    expect(handled).toBe(false);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "INVALID_USER_IDENTITY", retryable: false },
    });
  });

  it("rejects a cross-origin request before any session exists", async () => {
    const response = await handlePracticeRequest(
      request({
        origin: "https://evil.example",
        "x-demo-user-identity": identity,
      }),
      async () => undefined,
      "The session could not be recovered."
    );
    expect(response.status).toBe(403);
  });

  it("resumes the session only for the identity that created it", async () => {
    const first = openPracticeSession(request({}), identity);
    const cookie = `${WRITING_PRACTICE_COOKIE}=${first.token}`;
    const seen: string[] = [];
    await handlePracticeRequest(
      request({ cookie, "x-demo-user-identity": identity }),
      async (session) => {
        seen.push(session.sessionId);
      },
      "The session could not be recovered."
    );
    await handlePracticeRequest(
      request({
        cookie,
        "x-demo-user-identity": "00000000-0000-4000-8000-000000000002",
      }),
      async (session) => {
        seen.push(session.sessionId);
      },
      "The session could not be recovered."
    );
    expect(seen[0]).toBe(first.session.sessionId);
    expect(seen[1]).not.toBe(first.session.sessionId);
  });
});
