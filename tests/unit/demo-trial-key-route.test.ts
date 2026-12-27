import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/demo/key/trial/route";

const upstream = vi.fn<typeof fetch>();
const production = "https://api.aihubproduction.com";
const grant = {
  api_key: `aihub_sandbox_${"T".repeat(43)}`,
  user_id: "00000000-0000-4000-8000-000000000001",
  expires_at: "2026-12-01T00:00:00.000Z",
};

function request(init?: RequestInit) {
  return new Request("https://customer.test/app/api/demo/key/trial", {
    method: "POST",
    headers: {
      Origin: "https://customer.test",
      "X-Forwarded-For": "203.0.113.7, 198.51.100.25",
      "X-Real-IP": "198.51.100.25",
      "X-AIHUB-Visitor-IP": "192.0.2.4",
      "X-AIHUB-Client-Secret": "caller-secret",
    },
    ...init,
  });
}

beforeEach(() => {
  vi.stubGlobal("fetch", upstream);
  vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", production);
  vi.stubEnv("AIHUB_BASE_URL", "https://sandbox.aihubproduction.com");
  vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "server-secret");
  vi.stubEnv("AIHUB_PRODUCTION_WEB_SESSION_CLIENT_SECRET", "production-secret");
});

afterEach(() => {
  upstream.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Writing trial issuance BFF", () => {
  it("forwards only the trusted visitor context to Production and returns the grant without caching", async () => {
    const meta = { request_id: "req_trial" };
    upstream.mockResolvedValueOnce(
      Response.json(
        { data: { ...grant, unexpected: "internal" }, meta },
        { status: 201 }
      )
    );

    // Next's Node adapter supplies a stream even when the request has no bytes.
    const response = await POST(request({ body: "" }));

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ data: grant, meta });
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe(`${production}/v1/sandbox/demo/api-keys/trial`);
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      cache: "no-store",
    });
    expect(init?.body).toBe("{}");
    const headers = new Headers(init?.headers);
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("X-AIHUB-Client-Secret")).toBe(
      createHmac("sha256", "production-secret")
        .update("aihub-sandbox-trial-issuance:v1")
        .digest("base64url")
    );
    expect(headers.get("X-AIHUB-Visitor-IP")).toBe("198.51.100.25");
  });

  it("rejects a caller body or foreign origin before calling EduAI", async () => {
    expect(
      (await POST(request({ body: '{"organization_id":"chosen"}' }))).status
    ).toBe(400);
    expect(
      (await POST(request({ headers: { Origin: "https://foreign.test" } })))
        .status
    ).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("requires the configured secret and trusted IP even on a development host", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(
      (await POST(request({ headers: { "X-Forwarded-For": "198.51.100.25" } })))
        .status
    ).toBe(503);
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "");
    vi.stubEnv("AIHUB_PRODUCTION_WEB_SESSION_CLIENT_SECRET", "");
    expect((await POST(request())).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("does not use the localhost development mock for issuance", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", "http://127.0.0.1:3101");
    vi.stubEnv("AIHUB_PRODUCTION_E2E_MOCK_BASE_URL", "http://127.0.0.1:3101");
    expect((await POST(request())).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("preserves standard quota codes and retry hints without returning upstream text", async () => {
    upstream.mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: "QUOTA_EXCEEDED",
            message: "internal details",
            retryable: false,
            retry_after_ms: 5000,
          },
        },
        { status: 429 }
      )
    );
    const response = await POST(request());
    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.error).toMatchObject({
      code: "QUOTA_EXCEEDED",
      retryable: false,
      retry_after_ms: 5000,
    });
    expect(body.error.message).not.toContain("internal details");
  });
});
