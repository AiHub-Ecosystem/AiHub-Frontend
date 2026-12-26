import { describe, expect, it, vi } from "vitest";

import { createSessionApi } from "../../embed/writing-micro/src/session-api.js";
import type { FetchLike } from "../../embed/writing-micro/src/session-api.js";

const viewBody = {
  data: {
    exercise: {
      meta: {
        type: "gap_filling",
        exercise_id: "123e4567-e89b-52d3-a456-426614174000",
        instruction: "Fill.",
      },
      exercise: [{ questions_no: 1, question_text: "Fill." }],
    },
    attempts: [],
    expires_at: "2026-12-26T12:00:00.000Z",
  },
  meta: { request_id: "req-1" },
};

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** Records every call and answers from a queue, so no test touches the network. */
function fakeFetch(
  replies: Array<Response | Error>
): { fetchImpl: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const reply = replies.shift();
    if (reply instanceof Error) {
      throw reply;
    }
    if (!reply) {
      throw new Error("no reply queued");
    }
    return reply;
  };
  return { fetchImpl, calls };
}

describe("session transport", () => {
  it("sends the token only in the Authorization header, to a relative URL", async () => {
    const { fetchImpl, calls } = fakeFetch([jsonResponse(200, viewBody)]);
    const api = createSessionApi({ fetchImpl, token: "secret-token" });
    const result = await api.load();
    expect(result.ok).toBe(true);
    expect(calls[0]!.url).toBe("./session/exercise");
    const init = calls[0]!.init;
    expect(init.credentials).toBe("omit");
    expect(init.cache).toBe("no-store");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer secret-token"
    );
    expect(calls[0]!.url).not.toMatch(/secret-token/);
  });

  it("posts answers with an Idempotency-Key header", async () => {
    const attempt = {
      attempt_id: "a1",
      exercise_id: "123e4567-e89b-52d3-a456-426614174000",
      completed_at: null,
      server_receipt_time: "2026-12-26T00:00:01Z",
      status: "verified",
      score: { correct_count: 2, total: 3 },
    };
    const { fetchImpl, calls } = fakeFetch([jsonResponse(200, { data: attempt, meta: { request_id: "r" } })]);
    const api = createSessionApi({ fetchImpl, token: "t" });
    const result = await api.submit({ "1": "answer" }, "key-1");
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.attempt.score).toEqual({ correct_count: 2, total: 3 });
    expect(calls[0]!.url).toBe("./session/attempts");
    const init = calls[0]!.init;
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("key-1");
    expect(init.body).toBe(JSON.stringify({ answers: { "1": "answer" } }));
    expect(String(init.body)).not.toMatch(/\bt\b/);
  });

  it("treats a network failure and an unreadable body as a failed request", async () => {
    const offline = fakeFetch([new TypeError("Failed to fetch")]);
    expect((await createSessionApi({ ...offline, token: "t" }).load()).ok).toBe(
      false
    );
    const garbage = fakeFetch([
      new Response("<html>not json</html>", { status: 200 }),
    ]);
    const result = await createSessionApi({ ...garbage, token: "t" }).load();
    expect(result.ok).toBe(false);
  });

  it("treats a malformed success body as a failed request", async () => {
    const { fetchImpl } = fakeFetch([jsonResponse(200, { data: { exercise: {} } })]);
    expect((await createSessionApi({ fetchImpl, token: "t" }).load()).ok).toBe(false);
  });

  it("names an unsupported exercise type", async () => {
    const { fetchImpl } = fakeFetch([
      jsonResponse(
        200,
        {
          data: {
            exercise: {
              meta: { type: "short_writing", exercise_id: "e1" },
              exercise: [{ questions_no: 1, question_text: "Write." }],
            },
            attempts: [],
            expires_at: "2026-12-26T12:00:00.000Z",
          },
          meta: { request_id: "r" },
        }
      ),
    ]);
    const result = await createSessionApi({ fetchImpl, token: "t" }).load();
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result).toMatchObject({ unsupportedType: true });
  });

  it("keeps the status and the Retry-After header of a failed call", async () => {
    const { fetchImpl } = fakeFetch([
      jsonResponse(429, { error: { code: "RATE_LIMITED", message: "slow", request_id: "r", retryable: true } }, { "Retry-After": "120" }),
    ]);
    const result = await createSessionApi({ fetchImpl, token: "t" }).load();
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    if ("failure" in result) {
      expect(result.failure).toMatchObject({
        kind: "http",
        status: 429,
        retryAfterSeconds: 120,
      });
    } else {
      throw new Error("expected a failure");
    }
  });

  it("aborts a request that never answers", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl: FetchLike = (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        });
      const api = createSessionApi({ fetchImpl, token: "t", timeoutMs: 1000 });
      const pending = api.load();
      await vi.advanceTimersByTimeAsync(1000);
      const result = await pending;
      expect(result.ok).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts a response whose body never ends", async () => {
    vi.useFakeTimers();
    try {
      // The headers arrive at once, then the body stalls. The timeout must
      // cover the body too, or the frame hangs and every later submit queues
      // behind it.
      let rejectBody: ((reason: Error) => void) | undefined;
      const stalled = {
        ok: true,
        status: 200,
        headers: new Headers(),
        // Reads the body and never finishes until the signal is aborted.
        json: () =>
          new Promise((_resolve, reject) => {
            rejectBody = reject;
          }),
      } as unknown as Response;
      const fetchImpl: FetchLike = (_url, init) =>
        new Promise<Response>((resolve) => {
          init.signal?.addEventListener("abort", () =>
            rejectBody?.(new DOMException("Aborted", "AbortError"))
          );
          resolve(stalled);
        });
      const api = createSessionApi({ fetchImpl, token: "t", timeoutMs: 1000 });
      const pending = api.load();
      await vi.advanceTimersByTimeAsync(1000);
      const result = await pending;
      expect(result.ok).toBe(false);
      if (!result.ok && "failure" in result) {
        expect(result.failure).toMatchObject({ kind: "network" });
      }
    } finally {
      vi.useRealTimers();
    }
  });


});
