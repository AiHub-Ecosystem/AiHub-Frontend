import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  authenticatedAihubFetch: vi.fn(),
  originIsAllowed: vi.fn(),
  rejectedWebSessionCookie: vi.fn(),
  requireWebSession: vi.fn(),
  webSessionClearHeaders: vi.fn((headers: HeadersInit) => new Headers(headers)),
  webSessionIdFromRequest: vi.fn(),
}));
const aihubFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-session", () => auth);
vi.mock("@/lib/aihub-fetch", () => ({ aihubFetch }));

import { GET as getRoster } from "@/app/api/organizations/me/members/route";
import { PATCH as rename } from "@/app/api/organizations/[organizationId]/route";
import {
  GET as getKeys,
  POST as createKey,
} from "@/app/api/organizations/[organizationId]/api-keys/route";
import { DELETE as revokeKey } from "@/app/api/organizations/[organizationId]/api-keys/[apiKeyId]/route";
import { POST as rotateKey } from "@/app/api/organizations/[organizationId]/api-keys/[apiKeyId]/rotate/route";
import { GET as getAudit } from "@/app/api/organizations/[organizationId]/audit-events/route";
import { GET as getMembers } from "@/app/api/organizations/[organizationId]/members/route";
import {
  GET as getInvitations,
  POST as invite,
} from "@/app/api/organizations/[organizationId]/invitations/route";
import {
  GET as getIdentity,
  PUT as putIdentity,
} from "@/app/api/organizations/[organizationId]/identity-config/route";
import { GET as getUsage } from "@/app/api/organizations/[organizationId]/usage/route";
import { GET as getRequestLogs } from "@/app/api/organizations/[organizationId]/request-logs/route";
import { PUT as putWebhook } from "@/app/api/organizations/[organizationId]/webhooks/route";
import { POST as playground } from "@/app/api/playground/request/route";
import { consoleNav } from "@/components/console/console-nav";
import { parseOrganizationApiKeyList } from "@/lib/api-keys";
import { parseOrganizationRoster } from "@/lib/organizations";
import {
  SANDBOX_API_KEY,
  SANDBOX_ORGANIZATION,
  SANDBOX_ORGANIZATION_ID,
} from "@/lib/sandbox-organization";

const context = (organizationId = SANDBOX_ORGANIZATION_ID) => ({
  params: Promise.resolve({ organizationId, apiKeyId: SANDBOX_API_KEY.id }),
});

function request(method = "GET", body?: unknown) {
  return new Request("http://localhost:3000/app/api/x", {
    method,
    headers: {
      Origin: "http://localhost:3000",
      Host: "localhost:3000",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const row = (id: string) => ({
  organization_id: id,
  name: id,
  status: "active",
  entitlements: ["writing"],
  membership: { role: "owner" },
});

beforeEach(() => {
  vi.clearAllMocks();
  auth.originIsAllowed.mockReturnValue(true);
  auth.requireWebSession.mockResolvedValue(null);
  auth.rejectedWebSessionCookie.mockReturnValue(null);
  auth.webSessionIdFromRequest.mockReturnValue("s".repeat(43));
});

describe("Sandbox Organization", () => {
  it.each([0, 1, 3])(
    "is first in the roster of an account with %i Organizations",
    async (count) => {
      auth.authenticatedAihubFetch.mockResolvedValue(
        Response.json({
          data: {
            organizations: Array.from({ length: count }, (_, index) =>
              row(`org-${index}`)
            ),
          },
        })
      );
      const roster = parseOrganizationRoster(
        await (await getRoster(request())).json()
      );
      expect(roster).toHaveLength(count + 1);
      expect(roster?.[0]).toEqual(SANDBOX_ORGANIZATION);
    }
  );

  it("does not hide an unreadable roster", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(Response.json({ data: {} }));
    const response = await getRoster(request());
    expect(parseOrganizationRoster(await response.json())).toBeNull();
  });

  it("has one ready key", async () => {
    const response = await getKeys(request(), context());
    expect(parseOrganizationApiKeyList(await response.json())).toEqual([
      SANDBOX_API_KEY,
    ]);
    expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
  });

  it("answers its reads without calling EduAI", async () => {
    for (const read of [getAudit, getMembers, getInvitations, getUsage])
      expect((await read(request(), context())).status).toBe(200);
    expect((await getIdentity(request(), context())).status).toBe(404);
    expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
  });

  it("labels its request logs as preview data", async () => {
    const response = await getRequestLogs(request(), context());
    const payload = await response.json();
    expect(payload.source).toBe("preview");
    expect(payload.data.logs.length).toBeGreaterThan(20);
    expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["rename", rename, "PATCH"],
    ["create a key", createKey, "POST"],
    ["revoke a key", revokeKey, "DELETE"],
    ["rotate a key", rotateKey, "POST"],
    ["invite", invite, "POST"],
    ["configure identity", putIdentity, "PUT"],
    ["save a webhook", putWebhook, "PUT"],
  ] as const)("refuses to %s", async (_name, handler, method) => {
    const response = await handler(request(method), context());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: { code: "SANDBOX_READ_ONLY" },
    });
    expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
  });

  it("still needs a session", async () => {
    auth.requireWebSession.mockResolvedValue(
      new Response(null, { status: 401 })
    );
    expect((await getKeys(request(), context())).status).toBe(401);
  });

  it("answers the Playground with samples and calls nothing", async () => {
    const response = await playground(
      request("POST", {
        organizationId: SANDBOX_ORGANIZATION_ID,
        endpointId: "cham-chua.speaking.question-grade",
        // Production cannot be reached from the Sandbox Organization.
        environment: "production",
        values: { "X-User-Identity": "u1" },
        body: "{}",
      })
    );
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.status).toBe(200);
    expect(result.requestId).toMatch(/^req_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(JSON.parse(result.body).data.scores.overall).toBe(6.5);
    expect(aihubFetch).not.toHaveBeenCalled();
  });

  it("offers no billing, members or settings", () => {
    const labels = consoleNav(SANDBOX_ORGANIZATION).flatMap((group) =>
      group.items.map((item) => item.label)
    );
    expect(labels).toContain("Playground");
    expect(labels).not.toContain("Billing & Credit");
    expect(labels).not.toContain("Cài đặt");
  });
});

describe("a real Organization's keys", () => {
  it.each([[["sandbox"]], [["production", "sandbox"]]])(
    "refuses a key for %j",
    async (allowed_environments) => {
      const response = await createKey(
        request("POST", {
          name: "Key",
          scopes: ["writing.grade"],
          allowed_environments,
        }),
        context("org-1")
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { code: "PRODUCTION_KEYS_ONLY" },
      });
      expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
    }
  );
});
