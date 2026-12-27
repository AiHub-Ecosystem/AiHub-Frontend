import { describe, expect, it, vi } from "vitest";

import {
  GRADE_REQUEST_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  createSessionApi,
  type FetchLike,
} from "../../embed/writing-micro/src/session-api.js";
import { IMAGE_MAX_BYTES } from "../../embed/writing-micro/src/embed-session.js";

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

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** Records every call and answers from a queue, so no test touches the network. */
function fakeFetch(replies: Array<Response | Error>): {
  fetchImpl: FetchLike;
  calls: Call[];
} {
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
    const { fetchImpl, calls } = fakeFetch([
      jsonResponse(200, { data: attempt, meta: { request_id: "r" } }),
    ]);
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
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe(
      "key-1"
    );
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
    const { fetchImpl } = fakeFetch([
      jsonResponse(200, { data: { exercise: {} } }),
    ]);
    expect((await createSessionApi({ fetchImpl, token: "t" }).load()).ok).toBe(
      false
    );
  });

  it("names an unsupported exercise type", async () => {
    const { fetchImpl } = fakeFetch([
      jsonResponse(200, {
        data: {
          exercise: {
            meta: { type: "essay_unknown", exercise_id: "e1" },
            exercise: [{ questions_no: 1, question_text: "Write." }],
          },
          attempts: [],
          expires_at: "2026-12-26T12:00:00.000Z",
        },
        meta: { request_id: "r" },
      }),
    ]);
    const result = await createSessionApi({ fetchImpl, token: "t" }).load();
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result).toMatchObject({ unsupportedType: true });
  });

  it("supports writing submit results with an aggregate or null score", async () => {
    const base = {
      attempt_id: "a1",
      exercise_id: "123e4567-e89b-52d3-a456-426614174000",
      completed_at: null,
      server_receipt_time: "2026-12-26T00:00:01Z",
    };
    const { fetchImpl } = fakeFetch([
      jsonResponse(200, {
        data: { ...base, status: "verified", score: { aggregate: 8.5 } },
        meta: { request_id: "r1" },
      }),
      jsonResponse(200, {
        data: { ...base, attempt_id: "a2", status: "unverified", score: null },
        meta: { request_id: "r2" },
      }),
    ]);
    const api = createSessionApi({ fetchImpl, token: "t" });
    const first = await api.submit({ "1": "essay" }, "k1");
    expect(first.ok && first.attempt.score).toEqual({ aggregate: 8.5 });
    const second = await api.submit({ "1": "essay" }, "k2");
    expect(second.ok && second.attempt.score).toBeNull();
  });

  it("posts grades with Idempotency-Key and accepts 200 or 201 only", async () => {
    const grade = {
      grade_id: "g1",
      exercise_id: "e1",
      question_no: 1,
      score: 7,
      feedback: "Good cohesion.",
      created_at: "2026-12-27T00:00:00Z",
    };
    const { fetchImpl, calls } = fakeFetch([
      jsonResponse(200, { data: grade, meta: { request_id: "r1" } }),
      jsonResponse(201, {
        data: { ...grade, grade_id: "g2" },
        meta: { request_id: "r2" },
      }),
      jsonResponse(202, { data: grade, meta: { request_id: "r3" } }),
      jsonResponse(200, {
        data: { ...grade, question_no: 2 },
        meta: { request_id: "r4" },
      }),
    ]);
    const api = createSessionApi({ fetchImpl, token: "secret-token" });
    const first = await api.grade(1, "My essay", "grade-key-1");
    expect(first).toEqual({ ok: true, grade });
    expect(calls[0]!.url).toBe("./session/grades");
    expect(calls[0]!.url).not.toContain("secret-token");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.credentials).toBe("omit");
    expect(calls[0]!.init.cache).toBe("no-store");
    expect(calls[0]!.init.redirect).toBe("error");
    expect(
      (calls[0]!.init.headers as Record<string, string>)["Authorization"]
    ).toBe("Bearer secret-token");
    expect(
      (calls[0]!.init.headers as Record<string, string>)["Idempotency-Key"]
    ).toBe("grade-key-1");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      question_no: 1,
      user_answer: "My essay",
    });

    const second = await api.grade(1, "My essay", "grade-key-2");
    expect(second.ok && second.grade.grade_id).toBe("g2");
    const accepted202 = await api.grade(1, "My essay", "grade-key-3");
    expect(accepted202).toEqual({ ok: false, failure: { kind: "network" } });
    const wrongQuestion = await api.grade(1, "My essay", "grade-key-4");
    expect(wrongQuestion).toEqual({ ok: false, failure: { kind: "network" } });
  });

  it("gives grading its own 25s timeout separate from the 15s default", async () => {
    expect(REQUEST_TIMEOUT_MS).toBe(15_000);
    expect(GRADE_REQUEST_TIMEOUT_MS).toBe(25_000);
    vi.useFakeTimers();
    try {
      const fetchImpl: FetchLike = (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        });
      const api = createSessionApi({ fetchImpl, token: "t" });
      let settled = false;
      const pending = api.grade(1, "Essay", "k1").then((res) => {
        settled = true;
        return res;
      });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(5_000);
      const result = await pending;
      expect(settled).toBe(true);
      expect(result).toEqual({ ok: false, failure: { kind: "network" } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("fetches validated images as data URLs with the token in Authorization only", async () => {
    const bigBytes = new Uint8Array(10_000);
    bigBytes.fill(0x41);
    const { fetchImpl, calls } = fakeFetch([
      new Response(bigBytes, {
        status: 200,
        headers: { "Content-Type": "image/png; charset=binary" },
      }),
      new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      }),
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "Content-Type": "image/webp" },
      }),
    ]);
    const api = createSessionApi({ fetchImpl, token: "secret-token" });
    const png = await api.image(1);
    expect(png.ok).toBe(true);
    if (png.ok) {
      expect(png.dataUrl.startsWith("data:image/png;base64,")).toBe(true);
      expect(atob(png.dataUrl.split(",")[1]!)).toHaveLength(10_000);
    }
    expect(calls[0]!.url).toBe("./session/questions/1/image");
    expect(calls[0]!.url).not.toContain("secret-token");
    expect(calls[0]!.init.credentials).toBe("omit");
    expect(calls[0]!.init.cache).toBe("no-store");
    expect(calls[0]!.init.redirect).toBe("error");
    expect(
      (calls[0]!.init.headers as Record<string, string>)["Authorization"]
    ).toBe("Bearer secret-token");
    const jpeg = await api.image(2);
    expect(jpeg.ok && jpeg.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(
      true
    );
    const webp = await api.image(3);
    expect(webp.ok && webp.dataUrl.startsWith("data:image/webp;base64,")).toBe(
      true
    );
  });

  it("refuses disallowed image types, empty or oversized bodies, and invalid question numbers", async () => {
    expect(IMAGE_MAX_BYTES).toBe(10 * 1024 * 1024);
    const { fetchImpl, calls } = fakeFetch([
      new Response("<svg/>", {
        status: 200,
        headers: { "Content-Type": "image/svg+xml" },
      }),
      new Response(new Uint8Array(0), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      }),
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { "Content-Type": "image/png", "Content-Length": "100" },
      }),
      new Response(new Uint8Array([1, 2, 3, 4, 5]), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      }),
      new Response(new Uint8Array([1]), {
        status: 200,
        headers: { "Content-Type": "image/png", "Content-Length": "bad" },
      }),
      new Response(null, {
        status: 204,
        headers: { "Content-Type": "image/png" },
      }),
      jsonResponse(401, {
        error: {
          code: "UNAUTHORIZED",
          message: "ended",
          request_id: "r",
          retryable: false,
        },
      }),
    ]);
    const api = createSessionApi({ fetchImpl, token: "t", imageMaxBytes: 4 });
    expect((await api.image(0)).ok).toBe(false);
    expect(calls).toHaveLength(0);
    expect((await api.image(1)).ok).toBe(false);
    expect((await api.image(1)).ok).toBe(false);
    expect((await api.image(1)).ok).toBe(false);
    expect((await api.image(1)).ok).toBe(false);
    expect((await api.image(1)).ok).toBe(false);
    expect((await api.image(1)).ok).toBe(false);
    const unauth = await api.image(1);
    expect(unauth).toMatchObject({
      ok: false,
      failure: { kind: "http", status: 401 },
    });
  });

  it("aborts a stalled image request on timeout", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl: FetchLike = (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        });
      const api = createSessionApi({ fetchImpl, token: "t", timeoutMs: 1000 });
      const pending = api.image(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({
        ok: false,
        failure: { kind: "network" },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the status and the Retry-After header of a failed call", async () => {
    const { fetchImpl } = fakeFetch([
      jsonResponse(
        429,
        {
          error: {
            code: "RATE_LIMITED",
            message: "slow",
            request_id: "r",
            retryable: true,
          },
        },
        { "Retry-After": "120" }
      ),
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
