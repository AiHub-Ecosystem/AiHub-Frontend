import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/auth/register/route";

const values = {
  email: "new@example.test",
  username: "new-user",
  password: "correct horse battery staple",
};
const legalAcceptance = {
  terms_of_service_version: "2026-01-01-dev",
  privacy_policy_version: "2026-01-01-dev",
};

function registrationRequest(
  body: unknown = { ...values, legal_acceptance: legalAcceptance }
) {
  return new Request("http://localhost:3100/api/auth/register", {
    method: "POST",
    headers: {
      Origin: "http://localhost:3100",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.CUSTOMER_WEB_ORIGIN;
  delete process.env.AIHUB_BASE_URL;
});

describe("Customer Web registration BFF", () => {
  it("creates a pending User Account through EduAI without signing in", async () => {
    process.env.CUSTOMER_WEB_ORIGIN = "http://localhost:3100";
    process.env.AIHUB_BASE_URL = "http://127.0.0.1:3101";
    const upstreamFetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        {
          data: {
            email: values.email,
            username: values.username,
            status: "pending_verification",
          },
        },
        { status: 201 }
      )
    );

    const response = await POST(registrationRequest());

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const cookie = response.headers.get("set-cookie");
    expect(await response.json()).toEqual({
      status: "pending_verification",
    });
    expect(upstreamFetch).toHaveBeenCalledOnce();
    expect(upstreamFetch.mock.calls[0][0]).toBe(
      "http://127.0.0.1:3101/v1/auth/register"
    );
    const forwarded = JSON.parse(String(upstreamFetch.mock.calls[0][1]?.body));
    expect(forwarded).toMatchObject({
      ...values,
      legal_acceptance: legalAcceptance,
    });
    expect(forwarded.browser_binding).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie).toContain(
      `__Host-aihub_signup=${forwarded.browser_binding};`
    );
    expect(cookie).toContain(
      "Path=/; Max-Age=86400; HttpOnly; Secure; SameSite=Strict"
    );
  });

  it("rejects a Username outside the EduAI contract before calling EduAI", async () => {
    process.env.CUSTOMER_WEB_ORIGIN = "http://localhost:3100";
    const upstreamFetch = vi.spyOn(globalThis, "fetch");

    const response = await POST(
      registrationRequest({ ...values, username: "u".repeat(65) })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { code: "INVALID_REQUEST", fields: ["username"] },
    });
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("rejects passwords outside the backend length policy before calling EduAI", async () => {
    process.env.CUSTOMER_WEB_ORIGIN = "http://localhost:3100";
    const upstreamFetch = vi.spyOn(globalThis, "fetch");

    for (const password of ["😀".repeat(11), "x".repeat(129)]) {
      const response = await POST(registrationRequest({ ...values, password }));

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { code: "INVALID_REQUEST", fields: ["password"] },
      });
    }

    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("rejects registration without current legal document versions", async () => {
    process.env.CUSTOMER_WEB_ORIGIN = "http://localhost:3100";
    const upstreamFetch = vi.spyOn(globalThis, "fetch");

    const response = await POST(registrationRequest(values));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "LEGAL_ACCEPTANCE_REQUIRED" },
    });
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("maps duplicate email or Username without exposing upstream details", async () => {
    process.env.CUSTOMER_WEB_ORIGIN = "http://localhost:3100";
    process.env.AIHUB_BASE_URL = "http://127.0.0.1:3101";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        {
          error: {
            code: "AUTH_IDENTITY_UNAVAILABLE",
            message: "private provider detail",
          },
        },
        { status: 409 }
      )
    );

    const response = await POST(registrationRequest());

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "AUTH_IDENTITY_UNAVAILABLE" },
    });
  });

  it("maps stale legal document versions to a refreshable conflict", async () => {
    process.env.CUSTOMER_WEB_ORIGIN = "http://localhost:3100";
    process.env.AIHUB_BASE_URL = "http://127.0.0.1:3101";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        { error: { code: "LEGAL_ACCEPTANCE_REQUIRED" } },
        { status: 409 }
      )
    );

    const response = await POST(registrationRequest());

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "LEGAL_ACCEPTANCE_REQUIRED" },
    });
  });
});
