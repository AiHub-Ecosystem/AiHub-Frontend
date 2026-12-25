import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requireWebSession = vi.fn();
const aihubFetch = vi.fn();

vi.mock("@/lib/auth-session", () => ({
  requireWebSession: (request: Request) => requireWebSession(request),
}));
vi.mock("@/lib/aihub-fetch", () => ({
  aihubFetch: (...args: unknown[]) => aihubFetch(...args),
}));

import { POST } from "@/app/api/playground/request/route";
import { PUBLISHED_SAMPLE_ANSWER_URL } from "@/data/speaking-question";

const KEY = "aihub_sandbox_secretvalue123";

function call(
  body: unknown,
  headers: Record<string, string> = {},
  origin: string | null = "http://localhost:3000"
) {
  return POST(
    new Request("http://localhost:3000/app/api/playground/request", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        host: "localhost:3000",
        ...(origin ? { origin } : {}),
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
}

const reading = (extra: Record<string, unknown> = {}) => ({
  endpointId: "kho-de.reading.tests",
  environment: "sandbox",
  values: { limit: "3" },
  ...extra,
});

beforeEach(() => {
  requireWebSession.mockReset().mockResolvedValue(null);
  aihubFetch.mockReset().mockResolvedValue(
    new Response('{"data":[]}', {
      status: 200,
      statusText: "OK",
      headers: {
        "content-type": "application/json",
        "x-request-id": "req_01MA8YF8R032H8YJP4QWQQZ995",
      },
    })
  );
});

describe("POST /api/playground/request", () => {
  it("refuses a cross-origin request before anything else", async () => {
    const response = await call(reading(), {}, "https://evil.example");
    expect(response.status).toBe(403);
    expect(requireWebSession).not.toHaveBeenCalled();
    expect(aihubFetch).not.toHaveBeenCalled();
  });

  it("passes through the refusal of a missing Console session", async () => {
    requireWebSession.mockResolvedValue(new Response("{}", { status: 401 }));
    const response = await call(reading(), { "x-playground-api-key": KEY });
    expect(response.status).toBe(401);
    expect(aihubFetch).not.toHaveBeenCalled();
  });

  it("needs an API key for an endpoint that takes one", async () => {
    const prev = process.env.EDUAI_SANDBOX_API_KEY;
    delete process.env.EDUAI_SANDBOX_API_KEY;
    try {
      const response = await call(reading());
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { code: "API_KEY_REQUIRED" },
      });
      expect(aihubFetch).not.toHaveBeenCalled();
    } finally {
      if (prev !== undefined) process.env.EDUAI_SANDBOX_API_KEY = prev;
    }
  });

  it("falls back to EDUAI_SANDBOX_API_KEY on Sandbox only when no key is pasted", async () => {
    const prev = process.env.EDUAI_SANDBOX_API_KEY;
    process.env.EDUAI_SANDBOX_API_KEY = KEY;
    try {
      const sandboxRes = await call(reading());
      expect(sandboxRes.status).toBe(200);
      const init = aihubFetch.mock.calls[0][2] as RequestInit;
      expect((init.headers as Record<string, string>)["X-API-Key"]).toBe(KEY);

      const prodRes = await call(reading({ environment: "production" }), {
        "x-playground-confirm": "production",
      });
      expect(prodRes.status).toBe(400);
      expect(await prodRes.json()).toEqual({
        error: { code: "API_KEY_REQUIRED" },
      });
    } finally {
      if (prev === undefined) delete process.env.EDUAI_SANDBOX_API_KEY;
      else process.env.EDUAI_SANDBOX_API_KEY = prev;
    }
  });

  it("calls the pinned Sandbox host with the key in X-API-Key", async () => {
    const response = await call(reading(), { "x-playground-api-key": KEY });
    expect(response.status).toBe(200);
    const [, url, init] = aihubFetch.mock.calls[0] as [
      unknown,
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://sandbox.aihubproduction.com/v2/ielts/reading/tests?limit=3"
    );
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["X-API-Key"]).toBe(KEY);
    expect(init.redirect).toBe("error");
  });

  it("returns the upstream status and body, never the key", async () => {
    const response = await call(reading(), { "x-playground-api-key": KEY });
    const text = await response.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text)).toMatchObject({
      status: 200,
      requestId: "req_01MA8YF8R032H8YJP4QWQQZ995",
      body: '{"data":[]}',
      truncated: false,
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("passes an upstream error through as a result, not a failure", async () => {
    aihubFetch.mockResolvedValue(
      new Response('{"error":{"code":"AUTH_API_KEY_INVALID"}}', {
        status: 401,
        statusText: "Unauthorized",
        headers: { "content-type": "application/json" },
      })
    );
    const response = await call(reading(), { "x-playground-api-key": KEY });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 401 });
  });

  it("will not call Production without the confirmation header", async () => {
    const body = reading({ environment: "production" });
    const refused = await call(body, { "x-playground-api-key": KEY });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: { code: "PRODUCTION_NOT_CONFIRMED" },
    });
    expect(aihubFetch).not.toHaveBeenCalled();

    const allowed = await call(body, {
      "x-playground-api-key": KEY,
      "x-playground-confirm": "production",
    });
    expect(allowed.status).toBe(200);
    expect(aihubFetch.mock.calls[0][1]).toBe(
      "https://api.aihubproduction.com/v2/ielts/reading/tests?limit=3"
    );
  });

  it("skips the key for an endpoint that answers without one", async () => {
    const response = await call({
      endpointId: "kho-de.speaking.questions",
      environment: "sandbox",
      values: { part: "1" },
    });
    expect(response.status).toBe(200);
    const init = aihubFetch.mock.calls[0][2] as RequestInit;
    expect(init.headers).not.toHaveProperty("X-API-Key");
  });

  it("refuses an endpoint the catalog does not list, whatever the path", async () => {
    for (const endpointId of ["/v1/me", "../x", "bai-tap.writing.sample"]) {
      const response = await call(
        { endpointId, environment: "sandbox", values: {} },
        { "x-playground-api-key": KEY }
      );
      expect([404, 422]).toContain(response.status);
    }
    expect(aihubFetch).not.toHaveBeenCalled();
  });

  describe("Speaking", () => {
    const speaking = {
      endpointId: "cham-chua.speaking.question-grade",
      environment: "sandbox",
      values: { "X-User-Identity": "u" },
      body: '{"part":1,"question_id":"q"}',
    };
    const download = vi.fn();
    beforeEach(() => {
      download.mockReset();
      vi.stubGlobal("fetch", download);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("uploads EduAI's sample recording as the audio file", async () => {
      download.mockResolvedValue(new Response("webm-bytes"));
      const response = await call(speaking, { "x-playground-api-key": KEY });
      expect(response.status).toBe(200);
      expect(download.mock.calls[0][0]).toBe(PUBLISHED_SAMPLE_ANSWER_URL);
      const init = aihubFetch.mock.calls[0][2] as RequestInit;
      const form = init.body as FormData;
      const audio = form.get("audio") as File;
      expect(audio.name).toBe("eduai-sample-answer.webm");
      expect(await audio.text()).toBe("webm-bytes");
      expect(form.get("part")).toBe("1");
      expect(form.get("question_id")).toBe("q");
      expect(init.headers).not.toHaveProperty("Content-Type");
    });

    const upload = (name: string, bytes: number) => {
      const form = new FormData();
      form.set(
        "request",
        JSON.stringify({ ...speaking, environment: "production" })
      );
      form.set("audio", new File(["a".repeat(bytes)], name));
      return POST(
        new Request("http://localhost:3000/app/api/playground/request", {
          method: "POST",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            "x-playground-api-key": KEY,
            "x-playground-confirm": "production",
          },
          body: form,
        })
      );
    };

    it("never grades the caller's recording on EduAI's shared key", async () => {
      vi.stubEnv("EDUAI_SANDBOX_API_KEY", `aihub_sandbox_${"a".repeat(40)}`);
      const form = new FormData();
      form.set("request", JSON.stringify(speaking));
      form.set("audio", new File(["a".repeat(200)], "a.mp3"));
      const response = await POST(
        new Request("http://localhost:3000/app/api/playground/request", {
          method: "POST",
          headers: { host: "localhost:3000", origin: "http://localhost:3000" },
          body: form,
        })
      );
      vi.unstubAllEnvs();
      expect(response.status).toBe(400);
      expect(aihubFetch).not.toHaveBeenCalled();
    });

    it("sends the caller's own recording instead of the sample", async () => {
      expect((await upload("bài nói.m4a", 200)).status).toBe(200);
      expect(download).not.toHaveBeenCalled();
      const [, url, init] = aihubFetch.mock.calls[0] as [
        unknown,
        string,
        RequestInit,
      ];
      expect(url).toBe(
        "https://api.aihubproduction.com/v2/ielts/speaking/questions/grade"
      );
      const audio = (init.body as FormData).get("audio") as File;
      expect(audio.name).toBe("bài nói.m4a");
      expect(audio.size).toBe(200);
      expect((init.body as FormData).get("question_id")).toBe("q");
      expect((init.body as FormData).has("request")).toBe(false);
    });

    it("refuses a recording the API would not read", async () => {
      for (const [name, bytes] of [
        ["notes.txt", 200],
        ["empty.mp3", 5],
      ] as const)
        expect((await upload(name, bytes)).status, name).toBe(400);
      const huge = await call("x".repeat(27 * 1024 * 1024), {
        "Content-Type": "multipart/form-data; boundary=x",
      });
      expect(huge.status).toBe(413);
      expect(aihubFetch).not.toHaveBeenCalled();
    });

    it("sends nothing when the sample recording cannot be read", async () => {
      for (const outcome of [
        () => Promise.reject(new Error("offline")),
        () => Promise.resolve(new Response("gone", { status: 404 })),
        () => Promise.resolve(new Response("")),
      ]) {
        download.mockImplementation(outcome);
        const response = await call(speaking, { "x-playground-api-key": KEY });
        expect(response.status).toBe(502);
        expect(await response.json()).toEqual({
          error: { code: "SAMPLE_FILE_UNAVAILABLE" },
        });
      }
      expect(aihubFetch).not.toHaveBeenCalled();
    });
  });

  it("rejects malformed JSON and an oversized request", async () => {
    expect((await call("{nope", { "x-playground-api-key": KEY })).status).toBe(
      400
    );
    const huge = await call(
      { ...reading(), body: "x".repeat(1_000_000) },
      { "x-playground-api-key": KEY }
    );
    expect(huge.status).toBe(413);
  });

  it("reports an unreachable API without leaking the cause", async () => {
    aihubFetch.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.1"));
    const response = await call(reading(), { "x-playground-api-key": KEY });
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).not.toContain("ECONNREFUSED");
    expect(text).not.toContain(KEY);
  });
});
