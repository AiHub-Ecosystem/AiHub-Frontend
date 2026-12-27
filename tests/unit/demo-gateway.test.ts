import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DemoBoundaryError,
  DemoCredentialError,
  demoBffHeaders,
  readDemoUserIdentity,
  resolveDemoBaseUrl,
} from "@/lib/demo-gateway";

const sandboxHost = "sandbox.aihubproduction.com";
const productionHost = "api.aihubproduction.com";
const mockUrl = "http://127.0.0.1:3101";
const ingress = { "x-forwarded-for": "198.51.100.25" };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("The pinned host per environment", () => {
  it("routes Sandbox to the Sandbox host and Production to the Production host", () => {
    vi.stubEnv("AIHUB_SANDBOX_BASE_URL", `https://${sandboxHost}`);
    vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", `https://${productionHost}`);

    expect(resolveDemoBaseUrl("sandbox")).toBe(`https://${sandboxHost}`);
    expect(resolveDemoBaseUrl("production")).toBe(`https://${productionHost}`);
  });

  it("refuses to send a request to the host of the other environment", () => {
    vi.stubEnv("AIHUB_SANDBOX_BASE_URL", `https://${productionHost}`);
    vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", `https://${productionHost}`);

    expect(() => resolveDemoBaseUrl("sandbox")).toThrow(DemoBoundaryError);
  });

  it("refuses an environment it has no base URL for", () => {
    vi.stubEnv("AIHUB_SANDBOX_BASE_URL", `https://${sandboxHost}`);
    vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", undefined);

    expect(() => resolveDemoBaseUrl("production")).toThrow(DemoBoundaryError);
  });

  it("refuses a host that is not the pinned HTTPS one", () => {
    vi.stubEnv("AIHUB_SANDBOX_BASE_URL", "https://sandbox.example.test");

    expect(() => resolveDemoBaseUrl("sandbox")).toThrow(DemoBoundaryError);
  });

  it("refuses plaintext HTTP outside the local development mock", () => {
    vi.stubEnv("AIHUB_SANDBOX_BASE_URL", `http://${sandboxHost}`);
    vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", `https://${productionHost}`);

    expect(() => resolveDemoBaseUrl("sandbox")).toThrow(DemoBoundaryError);
  });

  it("accepts the configured local mock for each environment in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AIHUB_SANDBOX_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_SANDBOX_E2E_MOCK_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_PRODUCTION_E2E_MOCK_BASE_URL", mockUrl);

    expect(resolveDemoBaseUrl("sandbox")).toBe(mockUrl);
    expect(resolveDemoBaseUrl("production")).toBe(mockUrl);
  });

  it("accepts the configured local mock in production only under E2E testing", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AIHUB_SANDBOX_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_SANDBOX_E2E_MOCK_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_PRODUCTION_E2E_MOCK_BASE_URL", mockUrl);

    expect(() => resolveDemoBaseUrl("sandbox")).toThrow(DemoBoundaryError);

    vi.stubEnv("E2E_TESTING", "1");
    expect(resolveDemoBaseUrl("sandbox")).toBe(mockUrl);
    expect(resolveDemoBaseUrl("production")).toBe(mockUrl);
  });
});

describe("server-to-server demo headers", () => {
  it("uses the site's secret when the selected tier owns AIHUB_BASE_URL", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AIHUB_BASE_URL", `https://${productionHost}`);
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "server-only-secret");
    vi.stubEnv(
      "AIHUB_PRODUCTION_WEB_SESSION_CLIENT_SECRET",
      "wrong-tier-secret"
    );
    const request = new Request("https://customer.test/api/demo", {
      headers: { "x-forwarded-for": "203.0.113.7, 198.51.100.25" },
    });

    expect(demoBffHeaders(request, "production")).toEqual({
      "X-AIHUB-Client-Secret": "server-only-secret",
      "X-AIHUB-Visitor-IP": "198.51.100.25",
    });
  });

  it.each([
    ["production", "sandbox", "sandbox-secret"],
    ["sandbox", "production", "production-secret"],
  ] as const)(
    "uses the %s site's %s credential when calling the other tier",
    (ownTier, calledTier, calledSecret) => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv(
        "AIHUB_BASE_URL",
        `https://${ownTier === "production" ? productionHost : sandboxHost}`
      );
      vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", `${ownTier}-secret`);
      vi.stubEnv("AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET", "sandbox-secret");
      vi.stubEnv(
        "AIHUB_PRODUCTION_WEB_SESSION_CLIENT_SECRET",
        "production-secret"
      );
      const request = new Request("https://customer.test/api/demo", {
        headers: ingress,
      });

      expect(demoBffHeaders(request, calledTier)).toEqual({
        "X-AIHUB-Client-Secret": calledSecret,
        "X-AIHUB-Visitor-IP": "198.51.100.25",
      });
    }
  );

  it("fails closed when the selected other tier has no credential", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AIHUB_BASE_URL", `https://${productionHost}`);
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "production-secret");
    vi.stubEnv("AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET", undefined);

    expect(() =>
      demoBffHeaders(
        new Request("https://customer.test", { headers: ingress }),
        "sandbox"
      )
    ).toThrow(DemoBoundaryError);
  });

  it("does not substitute the site's credential for a missing other-tier value in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AIHUB_BASE_URL", `https://${productionHost}`);
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "production-secret");
    vi.stubEnv("AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET", undefined);

    expect(
      demoBffHeaders(
        new Request("http://localhost:3100", { headers: ingress }),
        "sandbox"
      )
    ).toEqual({ "X-AIHUB-Visitor-IP": "198.51.100.25" });
  });

  it("does not send the site's credential to the other pinned tier in E2E", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("E2E_TESTING", "1");
    vi.stubEnv("AIHUB_BASE_URL", `https://${productionHost}`);
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "production-secret");
    vi.stubEnv("AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET", undefined);

    expect(
      demoBffHeaders(
        new Request("http://localhost:3100", { headers: ingress }),
        "sandbox"
      )
    ).toEqual({ "X-AIHUB-Visitor-IP": "198.51.100.25" });
  });

  it("keeps the configured local mock credential in E2E", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("E2E_TESTING", "1");
    vi.stubEnv("AIHUB_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_PRODUCTION_E2E_MOCK_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "e2e-secret");

    expect(
      demoBffHeaders(new Request("http://localhost:3100"), "production")
    ).toEqual({
      "X-AIHUB-Client-Secret": "e2e-secret",
      "X-AIHUB-Visitor-IP": "127.0.0.1",
    });
  });

  it("derives trial issuance credential from the selected Production value", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AIHUB_BASE_URL", `https://${sandboxHost}`);
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "sandbox-secret");
    vi.stubEnv(
      "AIHUB_PRODUCTION_WEB_SESSION_CLIENT_SECRET",
      "production-secret"
    );

    const headers = demoBffHeaders(
      new Request("https://customer.test", {
        headers: { "x-real-ip": "198.51.100.25" },
      }),
      "production",
      "trial-issuance"
    ) as Record<string, string>;

    expect(headers["X-AIHUB-Client-Secret"]).toBe(
      createHmac("sha256", "production-secret")
        .update("aihub-sandbox-trial-issuance:v1")
        .digest("base64url")
    );
  });

  it("fails closed in production when the trusted ingress IP or BFF secret is absent", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "server-only-secret");
    expect(() =>
      demoBffHeaders(new Request("https://customer.test"), "production")
    ).toThrow(DemoBoundaryError);

    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", undefined);
    expect(() =>
      demoBffHeaders(
        new Request("https://customer.test", {
          headers: { "x-forwarded-for": "198.51.100.25" },
        }),
        "production"
      )
    ).toThrow(DemoBoundaryError);
  });

  it("uses loopback only for local requests without forwarded client IP", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(
      demoBffHeaders(new Request("http://localhost:3100/api/demo"), "sandbox")
    ).toEqual({ "X-AIHUB-Visitor-IP": "127.0.0.1" });
  });

  it("does not require the ingress IP under E2E testing in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("E2E_TESTING", "1");
    vi.stubEnv("AIHUB_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_PRODUCTION_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_PRODUCTION_E2E_MOCK_BASE_URL", mockUrl);
    vi.stubEnv("AIHUB_WEB_SESSION_CLIENT_SECRET", "server-only-secret");

    expect(
      demoBffHeaders(
        new Request("http://127.0.0.1:3100/api/demo"),
        "production"
      )
    ).toEqual({
      "X-AIHUB-Client-Secret": "server-only-secret",
      "X-AIHUB-Visitor-IP": "127.0.0.1",
    });
  });
});

describe("demo user identity", () => {
  it("accepts the end-user ID format supported by EduAI", () => {
    expect(
      readDemoUserIdentity(
        new Request("https://customer.test/api/demo", {
          headers: { "X-Demo-User-Identity": "customer_42" },
        })
      )
    ).toBe("customer_42");
    expect(
      readDemoUserIdentity(
        new Request("https://customer.test/api/demo", {
          headers: { "X-Demo-User-Identity": "x".repeat(6 * 1024) },
        })
      )
    ).toHaveLength(6 * 1024);
  });

  it("rejects values the EduAI identity contract cannot accept", () => {
    for (const value of ["", "two words", "é", "x".repeat(6 * 1024 + 1)]) {
      expect(() =>
        readDemoUserIdentity(
          new Request("https://customer.test/api/demo", {
            headers: { "X-Demo-User-Identity": value },
          })
        )
      ).toThrow(DemoCredentialError);
    }
  });
});
