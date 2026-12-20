import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  authenticatedAihubFetch: vi.fn(),
  originIsAllowed: vi.fn(() => true),
  rejectedWebSessionCookie: vi.fn(() => null),
  requireWebSession: vi.fn(async () => null),
  webSessionClearHeaders: vi.fn((headers: HeadersInit) => new Headers(headers)),
  webSessionIdFromRequest: vi.fn(() => "session"),
}));

vi.mock("@/lib/auth-session", () => auth);

import { GET as getMembers } from "@/app/api/organizations/[organizationId]/members/route";
import { GET as getAudit } from "@/app/api/organizations/[organizationId]/audit-events/route";
import {
  GET as getInvitations,
  POST as invite,
} from "@/app/api/organizations/[organizationId]/invitations/route";
import {
  auditActionLabel,
  parseAuditEvents,
  parseInvitationInput,
  parseMemberList,
} from "@/lib/organization-members";

const context = (organizationId = "org-1") => ({
  params: Promise.resolve({ organizationId }),
});
const meta = { request_id: "req_01M3B7FRTFBA7ZEN6YJP8KCBEY" };
const event = {
  event_id: "oae_01M3B7FRTFBA7ZEN6YJP8KCB01",
  action: "api_key.created",
  outcome: "applied",
  actor_source: "authenticated_user",
  target_type: "api_key",
  target_label: "Backend",
  detail: {},
  actor_username: "owner",
  originating_request_id: "req_x",
  occurred_at: "2026-12-12T02:55:00.000Z",
};
const UUID = "3b241101-e2bb-4255-8caf-4136c566a962";

beforeEach(() => {
  vi.clearAllMocks();
  auth.originIsAllowed.mockReturnValue(true);
  auth.requireWebSession.mockResolvedValue(null);
});

describe("member parsers", () => {
  it("keeps the contract's fields and rejects a malformed row", () => {
    expect(
      parseMemberList({
        data: {
          members: [
            { username: "a", role: "admin", status: "active", extra: 1 },
          ],
          next_cursor: null,
        },
      })
    ).toEqual({
      items: [{ username: "a", role: "admin", status: "active" }],
      next_cursor: null,
    });
    expect(
      parseMemberList({
        data: {
          members: [{ username: "a", role: "root", status: "active" }],
          next_cursor: null,
        },
      })
    ).toBeNull();
    expect(parseMemberList({ data: { members: [] } })).toBeNull();
  });

  it("keeps a redacted audit label as null", () => {
    const parsed = parseAuditEvents({
      data: { events: [{ ...event, target_label: null }], next_cursor: "c1" },
    });
    expect(parsed?.items[0].target_label).toBeNull();
    expect(parsed?.next_cursor).toBe("c1");
    expect(Object.keys(parsed!.items[0])).not.toContain(
      "originating_request_id"
    );
  });

  it("validates an invitation", () => {
    expect(
      parseInvitationInput({ email: " dev@x.vn ", role: "member" })
    ).toEqual({
      email: "dev@x.vn",
      role: "member",
    });
    expect(parseInvitationInput({ email: "nope", role: "member" })).toBeNull();
    expect(parseInvitationInput({ email: "a@b.c", role: "root" })).toBeNull();
  });

  it("labels audit actions and keeps unknown ones", () => {
    expect(auditActionLabel("api_key.revoked")).toBe("thu hồi API key");
    expect(auditActionLabel("future.action")).toBe("future.action");
  });
});

describe("member BFF routes", () => {
  it("relays the member list for the Organization", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({
        data: {
          members: [{ username: "a", role: "owner", status: "active" }],
          next_cursor: null,
        },
        meta,
      })
    );
    const response = await getMembers(
      new Request(
        "http://x/app/api/organizations/org-1/members?limit=10&evil=1"
      ),
      context()
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: {
        items: [{ username: "a", role: "owner", status: "active" }],
        next_cursor: null,
      },
    });
    expect(auth.authenticatedAihubFetch.mock.calls[0][2]).toBe(
      "/v1/organizations/org-1/members?limit=10"
    );
  });

  it("passes EduAI's refusal through", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 })
    );
    const response = await getAudit(
      new Request("http://x/app/api/organizations/org-1/audit-events"),
      context()
    );
    expect(response.status).toBe(403);
  });

  it("answers 502 for a body that breaks the contract", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({
        data: { events: [{ event_id: 1 }], next_cursor: null },
        meta,
      })
    );
    const response = await getAudit(
      new Request("http://x/app/api/organizations/org-1/audit-events"),
      context()
    );
    expect(response.status).toBe(502);
  });

  it("refuses an unusable Organization id without calling EduAI", async () => {
    const response = await getInvitations(
      new Request("http://x/app/api/organizations/a%2Fb/invitations"),
      context("a/b")
    );
    expect(response.status).toBe(404);
    expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
  });

  it("forwards an invitation with its idempotency key", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json(
        {
          data: {
            invitation_id: "oiv_01M3B7FRTFBA7ZEN6YJP8KCB01",
            organization_id: "org-1",
            email: "dev@x.vn",
            role: "member",
            status: "pending",
            expires_at: "2026-12-19T00:00:00.000Z",
            email_delivery_status: "queued",
          },
          meta,
        },
        { status: 201 }
      )
    );
    const response = await invite(
      new Request("http://x/app/api/organizations/org-1/invitations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": UUID,
        },
        body: JSON.stringify({ email: "dev@x.vn", role: "member" }),
      }),
      context()
    );
    expect(response.status).toBe(201);
    const init = auth.authenticatedAihubFetch.mock.calls[0][3] as RequestInit;
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe(UUID);
    expect(JSON.parse(init.body as string)).toEqual({
      email: "dev@x.vn",
      role: "member",
    });
  });

  it("rejects an invitation without a valid idempotency key or from another origin", async () => {
    const body = JSON.stringify({ email: "dev@x.vn", role: "member" });
    const missingKey = await invite(
      new Request("http://x/i", { method: "POST", body }),
      context()
    );
    expect(missingKey.status).toBe(400);
    auth.originIsAllowed.mockReturnValue(false);
    const foreign = await invite(
      new Request("http://x/i", {
        method: "POST",
        headers: { "Idempotency-Key": UUID },
        body,
      }),
      context()
    );
    expect(foreign.status).toBe(403);
    expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
  });
});
