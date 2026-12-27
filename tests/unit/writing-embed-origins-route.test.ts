import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  authenticatedAihubFetch: vi.fn(),
  originIsAllowed: vi.fn(() => true),
  requireWebSession: vi.fn(async () => null),
  webSessionIdFromRequest: vi.fn(() => "session"),
}));
vi.mock("@/lib/auth-session", () => auth);

import {
  DELETE,
  GET,
  POST,
} from "@/app/api/organizations/[organizationId]/writing-embed-origins/route";

const context = (organizationId = "org-1") => ({
  params: Promise.resolve({ organizationId }),
});
const item = {
  environment: "sandbox",
  embed_id: "embed-1",
  origins: ["https://app.example.com"],
};
const meta = { request_id: "req_01M3B7FRTFBA7ZEN6YJP8KCBEY" };
const req = (
  method: string,
  body?: unknown,
  url = "http://x/app/api/organizations/org-1/writing-embed-origins"
) =>
  new Request(url, {
    method,
    headers: {
      Origin: "http://x",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.resetAllMocks();
  auth.originIsAllowed.mockReturnValue(true);
  auth.requireWebSession.mockResolvedValue(null);
  auth.webSessionIdFromRequest.mockReturnValue("session");
});

describe("Writing iframe origin BFF", () => {
  it("parses list responses and calls AIHUB with the session", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({
        data: {
          origin_limit: 20,
          configurations: [
            { environment: "production", embed_id: null, origins: [] },
            item,
          ],
        },
        meta,
      })
    );
    const response = await GET(req("GET"), context());
    expect(response.status).toBe(200);
    expect(auth.authenticatedAihubFetch).toHaveBeenCalledWith(
      expect.any(Request),
      "session",
      "/v1/organizations/org-1/writing-embed-origins"
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("guards and forwards add and remove mutations", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({ data: item, meta })
    );
    const added = await POST(
      req("POST", {
        environment: "sandbox",
        origin: "https://app.example.com",
      }),
      context()
    );
    expect(added.status).toBe(200);
    expect(
      (auth.authenticatedAihubFetch.mock.calls[0]?.[3] as RequestInit).body
    ).toBe(
      JSON.stringify({
        environment: "sandbox",
        origin: "https://app.example.com",
      })
    );
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({ data: item, meta })
    );
    const removed = await DELETE(
      req(
        "DELETE",
        undefined,
        "http://x/app/api/organizations/org-1/writing-embed-origins?environment=sandbox&origin=https%3A%2F%2Fapp.example.com"
      ),
      context()
    );
    expect(removed.status).toBe(200);
    expect(auth.authenticatedAihubFetch.mock.calls[1]?.[2]).toContain(
      "environment=sandbox"
    );
  });

  it("allows removal of a legacy origin while bounding the query value", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({
        data: { ...item, origins: ["https://legacy.example.com/old-path"] },
        meta,
      })
    );
    const response = await DELETE(
      req(
        "DELETE",
        undefined,
        "http://x/app/api/organizations/org-1/writing-embed-origins?environment=sandbox&origin=https%3A%2F%2Flegacy.example.com%2Fold-path"
      ),
      context()
    );
    expect(response.status).toBe(200);
    expect(auth.authenticatedAihubFetch.mock.calls[0]?.[2]).toContain(
      "origin=https%3A%2F%2Flegacy.example.com%2Fold-path"
    );
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json({ data: item, meta })
    );
    const maxOrigin = "a".repeat(2048);
    const maxLength = await DELETE(
      req(
        "DELETE",
        undefined,
        `http://x/app/api/organizations/org-1/writing-embed-origins?environment=sandbox&origin=${maxOrigin}`
      ),
      context()
    );
    expect(maxLength.status).toBe(200);
    expect(auth.authenticatedAihubFetch.mock.calls[1]?.[2]).toContain(
      `origin=${maxOrigin}`
    );
    const emptyOrigin = await DELETE(
      req(
        "DELETE",
        undefined,
        "http://x/app/api/organizations/org-1/writing-embed-origins?environment=sandbox&origin="
      ),
      context()
    );
    expect(emptyOrigin.status).toBe(400);
    const tooLong = await DELETE(
      req(
        "DELETE",
        undefined,
        `http://x/app/api/organizations/org-1/writing-embed-origins?environment=sandbox&origin=${"a".repeat(2049)}`
      ),
      context()
    );
    expect(tooLong.status).toBe(400);
  });

  it("blocks cross-origin requests, invalid origins, and Sandbox Organization access", async () => {
    auth.originIsAllowed.mockReturnValue(false);
    expect(
      (
        await POST(
          req("POST", {
            environment: "sandbox",
            origin: "https://app.example.com",
          }),
          context()
        )
      ).status
    ).toBe(403);
    auth.originIsAllowed.mockReturnValue(true);
    expect(
      (
        await POST(
          req("POST", {
            environment: "production",
            origin: "http://localhost:3000",
          }),
          context()
        )
      ).status
    ).toBe(400);
    expect(
      (
        await POST(
          req("POST", {
            environment: "production",
            origin: "",
          }),
          context()
        )
      ).status
    ).toBe(400);
    expect(
      (
        await POST(
          req("POST", {
            environment: "production",
            origin: "x".repeat(2049),
          }),
          context()
        )
      ).status
    ).toBe(400);
    expect((await GET(req("GET"), context("org_sandbox"))).status).toBe(404);
    expect(auth.authenticatedAihubFetch).not.toHaveBeenCalled();
  });

  it("maps safe upstream refusals and outages without forwarding raw bodies", async () => {
    auth.authenticatedAihubFetch.mockResolvedValue(
      Response.json(
        {
          error: {
            code: "ORGANIZATION_CREATION_LIMIT_REACHED",
            message: "private",
          },
        },
        { status: 409 }
      )
    );
    const refused = await POST(
      req("POST", {
        environment: "sandbox",
        origin: "https://app.example.com",
      }),
      context()
    );
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: { code: "ORGANIZATION_CREATION_LIMIT_REACHED" },
    });
    auth.authenticatedAihubFetch.mockRejectedValue(new Error("private"));
    const outage = await GET(req("GET"), context());
    expect(outage.status).toBe(503);
    expect(await outage.json()).toEqual({
      error: { code: "WRITING_EMBED_ORIGIN_LIST_UNAVAILABLE" },
    });
  });
});
