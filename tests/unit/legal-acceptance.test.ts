import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  authenticatedAihubFetch: vi.fn(),
  originIsAllowed: vi.fn(),
  requireWebSession: vi.fn(),
  webSessionIdFromRequest: vi.fn(),
}));
vi.mock("@/lib/auth-session", () => auth);
vi.mock("@/lib/account-avatar", () => ({
  noStore: { "Cache-Control": "no-store" },
  upstreamFailure: vi.fn(async (response: Response) => response),
}));
vi.mock("@/lib/dpop-handshake", () => ({
  dpopHandshakeResponse: vi.fn(async () => null),
}));

import { GET as getAccount } from "@/app/api/account/route";
import { POST as postLegalAcceptance } from "@/app/api/account/legal-acceptances/route";
import { GET as getCurrentVersions } from "@/app/api/legal-acceptance/current/route";
import { currentLegalDocumentVersions } from "@/lib/legal-acceptance";

const status = {
  current: {
    terms_of_service: "2026-05-01",
    privacy_policy: "2026-05-01",
  },
  accepted: { terms_of_service: null, privacy_policy: null },
  requires_acceptance: true,
};

function request(body?: unknown) {
  return new Request("http://localhost/api/account/legal-acceptances", {
    method: "POST",
    headers: {
      Origin: "http://localhost",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.originIsAllowed.mockReturnValue(true);
  auth.requireWebSession.mockResolvedValue(null);
  auth.webSessionIdFromRequest.mockReturnValue("s".repeat(43));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("legal acceptance BFF", () => {
  it("serves current versions without caching and uses the dev default", async () => {
    vi.stubEnv("NODE_ENV", "test");
    delete process.env.AIHUB_TERMS_VERSION;
    delete process.env.AIHUB_PRIVACY_POLICY_VERSION;

    const response = await getCurrentVersions();

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      data: {
        terms_of_service_version: "2026-01-01-dev",
        privacy_policy_version: "2026-01-01-dev",
      },
    });
  });

  it("fails closed when production versions are missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.AIHUB_TERMS_VERSION;
    delete process.env.AIHUB_PRIVACY_POLICY_VERSION;

    expect(currentLegalDocumentVersions()).toBeNull();
    const response = await getCurrentVersions();
    expect(response.status).toBe(503);
  });

  it("passes the current legal status through the account BFF", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({ data: { username: "member", legal_acceptance: status } })
    );

    const response = await getAccount(
      new Request("http://localhost/api/account")
    );

    expect((await response.json()).data.legal_acceptance).toEqual(status);
  });

  it("records one or both supplied current versions through Auth", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({ data: { legal_acceptance: status } })
    );

    const response = await postLegalAcceptance(
      request({
        terms_of_service_version: status.current.terms_of_service,
      })
    );

    expect(response.status).toBe(200);
    expect(auth.authenticatedAihubFetch).toHaveBeenCalledWith(
      expect.any(Request),
      "s".repeat(43),
      "/v1/me/legal-acceptances",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          terms_of_service_version: status.current.terms_of_service,
        }),
      })
    );
  });

  it("rejects empty or malformed acceptance requests before contacting EduAI", async () => {
    for (const body of [
      undefined,
      {},
      { terms_of_service_version: "bad version" },
    ]) {
      const response = await postLegalAcceptance(request(body));
      expect(response.status).toBe(400);
    }
    expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
  });
});
