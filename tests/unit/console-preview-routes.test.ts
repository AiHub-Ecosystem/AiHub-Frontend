import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  authenticatedAihubFetch: vi.fn(),
  originIsAllowed: vi.fn(),
  rejectedWebSessionCookie: vi.fn(),
  requireWebSession: vi.fn(),
  webSessionClearHeaders: vi.fn((headers: HeadersInit) => new Headers(headers)),
  webSessionIdFromRequest: vi.fn(),
}));

vi.mock("@/lib/auth-session", () => auth);

import { GET as getUsage } from "@/app/api/organizations/[organizationId]/usage/route";
import { GET as getRequestLogs } from "@/app/api/organizations/[organizationId]/request-logs/route";
import { GET as getBilling } from "@/app/api/organizations/[organizationId]/billing/route";
import { GET as getQuality } from "@/app/api/organizations/[organizationId]/quality/route";
import {
  GET as getWebhooks,
  PUT as putWebhook,
} from "@/app/api/organizations/[organizationId]/webhooks/route";
import { POST as rotateSecret } from "@/app/api/organizations/[organizationId]/webhooks/signing-secret/rotate/route";
import { POST as testDelivery } from "@/app/api/organizations/[organizationId]/webhooks/test-deliveries/route";
import { DEMO_SESSION_TOKEN } from "@/lib/demo-auth";
import {
  PREVIEW_TEST_SIGNING_SECRET,
  verifyWebhookSignature,
} from "@/lib/webhook-signature";

function roster(role: string, status = "active") {
  return Response.json({
    data: {
      organizations: [
        {
          organization_id: "org-1",
          name: "Org",
          status,
          entitlements: [],
          membership: { role },
        },
      ],
    },
  });
}

const context = (organizationId = "org-1") => ({
  params: Promise.resolve({ organizationId }),
});

function request(method = "GET", body?: unknown) {
  return new Request("http://localhost/app/api/organizations/org-1/x", {
    method,
    headers: { Origin: "http://localhost", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.originIsAllowed.mockReturnValue(true);
  auth.requireWebSession.mockResolvedValue(null);
  auth.rejectedWebSessionCookie.mockReturnValue(null);
  auth.webSessionClearHeaders.mockImplementation(
    (headers: HeadersInit) => new Headers(headers)
  );
  auth.webSessionIdFromRequest.mockReturnValue("s".repeat(43));
});

describe("Console preview BFF", () => {
  it("says usage is unavailable and checks membership on the pinned roster", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(roster("member"));
    const response = await getUsage(request(), context());
    expect(response.status).toBe(200);
    expect(response.headers.get("X-AIHUB-Data-Source")).toBe("unavailable");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      source: "unavailable",
      data: null,
    });
    expect(auth.authenticatedAihubFetch).toHaveBeenCalledWith(
      expect.any(Request),
      "s".repeat(43),
      "/v1/organizations/me/members"
    );
  });

  it("returns no invented request log for a real Organization", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(roster("member"));
    const response = await getRequestLogs(request(), context());
    expect(await response.json()).toEqual({
      source: "unavailable",
      data: null,
    });
  });

  it("returns no invented plan or invoice for billing", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(roster("owner"));
    const response = await getBilling(request(), context());
    expect(await response.json()).toEqual({
      source: "unavailable",
      data: null,
    });
  });

  it("shows no sample billing to the local demo session either", async () => {
    auth.webSessionIdFromRequest.mockReturnValue(DEMO_SESSION_TOKEN);
    const response = await getBilling(request(), context("org_demo_wispace"));
    expect(await response.json()).toEqual({
      source: "unavailable",
      data: null,
    });
  });

  it.each([
    ["webhooks", getWebhooks],
    ["quality", getQuality],
  ])("returns no invented %s data", async (_, get) => {
    auth.authenticatedAihubFetch.mockResolvedValue(roster("owner"));
    const response = await get(request(), context());
    expect(await response.json()).toEqual({
      source: "unavailable",
      data: null,
    });
  });

  it("answers 404 for an Organization the caller does not belong to", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(roster("owner"));
    expect((await getQuality(request(), context("org-2"))).status).toBe(404);
  });

  it("keeps billing and webhooks from plain members", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(roster("member"));
    expect((await getBilling(request(), context())).status).toBe(403);
    auth.authenticatedAihubFetch.mockResolvedValue(roster("member"));
    expect((await getWebhooks(request(), context())).status).toBe(403);
  });

  it("lets an owner of a suspended Organization see billing but not webhooks", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      roster("owner", "suspended")
    );
    expect((await getBilling(request(), context())).status).toBe(200);
    auth.authenticatedAihubFetch.mockResolvedValue(
      roster("owner", "suspended")
    );
    expect((await getWebhooks(request(), context())).status).toBe(403);
  });

  it("returns the session refusal without touching EduAI", async () => {
    auth.requireWebSession.mockResolvedValue(
      new Response(null, { status: 401 })
    );
    expect((await getUsage(request(), context())).status).toBe(401);
    expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin mutation before reading the session", async () => {
    auth.originIsAllowed.mockReturnValue(false);
    expect((await rotateSecret(request("POST"), context())).status).toBe(403);
    expect(auth.requireWebSession).not.toHaveBeenCalled();
  });

  it("returns a signing secret once on the first save, masked afterwards", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(roster("owner"));
    const first = await (
      await putWebhook(
        request("PUT", {
          callback_url: "https://example.edu.vn/hook",
          issue_signing_secret: true,
        }),
        context()
      )
    ).json();
    expect(first.data.signing_secret).toMatch(/^whsec_/);
    expect(first.data.endpoint.signing_secret_masked).toMatch(/^whsec_•+/);
    auth.authenticatedAihubFetch.mockResolvedValue(roster("owner"));
    const second = await (
      await putWebhook(
        request("PUT", { callback_url: "https://example.edu.vn/hook" }),
        context()
      )
    ).json();
    expect(second.data.signing_secret).toBeUndefined();
    auth.authenticatedAihubFetch.mockResolvedValue(roster("owner"));
    expect(
      (
        await putWebhook(
          request("PUT", { callback_url: "http://example.edu.vn" }),
          context()
        )
      ).status
    ).toBe(400);
  });

  it("signs the test delivery with the published test secret, verifiable by receivers", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(roster("owner"));
    const response = await testDelivery(
      request("POST", { callback_url: "https://example.edu.vn/hook" }),
      context()
    );
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(data.delivery.status_code).toBeNull();
    expect(
      verifyWebhookSignature({
        header: data.request.headers["X-EduAI-Signature"],
        rawBody: data.request.body,
        secret: PREVIEW_TEST_SIGNING_SECRET,
        nowSeconds: Math.floor(Date.now() / 1000),
      })
    ).toEqual({ ok: true });
  });
});
