import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aihubFetch } from "@/lib/aihub-fetch";
import { POST as login } from "@/app/api/auth/login/route";
import {
  authenticatedAihubFetch,
  clearWebSessionCache,
  getCurrentWebSession,
} from "@/lib/auth-session";

const upstream = "https://api.aihubproduction.com";
const origin = "http://localhost:3100";
const requestIds = [
  "req_01M8NWNEBVK9XWYBSNRD3GVXFS",
  "req_01M8NWNF69GQYAQXAGNCWS19Z8",
  "req_01M8NWNFDCDJ9RGA5TZA1EQ0B3",
  "req_01M8NWNFDCDJ9RGA5TZA1EQ0B4",
];
const token = "j".repeat(43);

function records() {
  return vi.mocked(console.info).mock.calls.map(([line]) => {
    return JSON.parse(String(line)) as Record<string, unknown>;
  });
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  clearWebSessionCache(token);
});

describe("AIHUB request correlation", () => {
  it.each([200, 201, 401, 429, 503])(
    "records the upstream request ID and ingress visitor for HTTP %s",
    async (status) => {
      const headers = new Headers({
        "X-Real-IP": "198.51.100.10",
        "X-Request-Id": "visitor-chosen-id",
        "X-Forwarded-For": "192.0.2.99",
        "X-AIHUB-End-User-IP": "192.0.2.98",
      });
      const response = new Response("unchanged", {
        status,
        headers: { "X-Request-Id": requestIds[0] },
      });
      const init = {
        signal: AbortSignal.timeout(8_000),
        cache: "no-store",
      } as const;
      const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);

      const result = await aihubFetch(headers, `${upstream}/v1/account`, init);

      expect(result).toBe(response);
      expect(result.bodyUsed).toBe(false);
      expect(await result.text()).toBe("unchanged");
      expect(fetch).toHaveBeenCalledExactlyOnceWith(
        `${upstream}/v1/account`,
        init
      );
      expect(records()).toEqual([
        {
          event: "aihub_request",
          timestamp: expect.any(String),
          bff_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
          aihub_request_id: requestIds[0],
          aihub_request_id_state: "present",
          visitor_ip: "198.51.100.10",
          visitor_ip_source: "ingress_x_real_ip",
          upstream_origin: upstream,
          status,
          outcome: "response",
        },
      ]);
    }
  );

  it.each(["2001:db8::1234", "::ffff:198.51.100.10"])(
    "retains the ingress IP representation and precision for %s",
    async (ip) => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
      await aihubFetch(new Headers({ "X-Real-IP": ip }), upstream);
      expect(records()[0]).toMatchObject({ visitor_ip: ip });
    }
  );

  it.each([undefined, "garbage", "198.51.100.10, 192.0.2.1"])(
    "marks unavailable or invalid visitor evidence (%s) without a forwarding fallback",
    async (ip) => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
      const headers = new Headers({ "X-Forwarded-For": "192.0.2.99" });
      if (ip !== undefined) headers.set("X-Real-IP", ip);
      await aihubFetch(headers, upstream);
      expect(records()[0]).toMatchObject({
        visitor_ip: null,
        visitor_ip_source: ip === undefined ? "unavailable" : "invalid",
      });
      expect(JSON.stringify(records())).not.toContain("192.0.2.99");
    }
  );

  it.each([null, "attacker-controlled-value", `req_${"X".repeat(500)}`])(
    "marks a missing or invalid upstream ID (%s) without inspecting response data",
    async (id) => {
      const response = Response.json(
        { meta: { request_id: "body-secret" } },
        {
          headers: id === null ? {} : { "X-Request-Id": id },
        }
      );
      vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
      await aihubFetch(new Headers(), upstream);
      expect(response.bodyUsed).toBe(false);
      expect(records()[0]).toMatchObject({
        aihub_request_id: null,
        aihub_request_id_state: id === null ? "missing" : "invalid",
      });
      expect(JSON.stringify(records())).not.toMatch(
        /body-secret|attacker-controlled|X{100}/
      );
    }
  );

  it("keeps interleaved attempts grouped by their originating request", async () => {
    const first = new Headers({ "X-Real-IP": "198.51.100.10" });
    const second = new Headers({ "X-Real-IP": "198.51.100.11" });
    const resolvers: Array<(response: Response) => void> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      return new Promise<Response>((resolve) => resolvers.push(resolve));
    });
    const calls = [
      aihubFetch(first, upstream),
      aihubFetch(second, upstream),
      aihubFetch(first, upstream),
    ];
    for (const index of [1, 2, 0]) {
      resolvers[index](
        new Response(null, {
          headers: { "X-Request-Id": requestIds[index] },
        })
      );
    }
    await Promise.all(calls);

    const byId = new Map(
      records().map((record) => [record.aihub_request_id, record])
    );
    expect(byId.get(requestIds[0])?.bff_request_id).toBe(
      byId.get(requestIds[2])?.bff_request_id
    );
    expect(byId.get(requestIds[0])?.bff_request_id).not.toBe(
      byId.get(requestIds[1])?.bff_request_id
    );
    expect(byId.get(requestIds[1])?.visitor_ip).toBe("198.51.100.11");
  });

  it("preserves transport errors and records that no upstream ID was received", async () => {
    const error = new Error("secret-bearing-network-error");
    vi.spyOn(globalThis, "fetch").mockRejectedValue(error);
    await expect(aihubFetch(undefined, upstream)).rejects.toBe(error);
    expect(records()[0]).toMatchObject({
      bff_request_id: null,
      aihub_request_id: null,
      aihub_request_id_state: "unavailable",
      visitor_ip: null,
      status: null,
      outcome: "transport_error",
    });
    expect(JSON.stringify(records())).not.toContain(error.message);
  });

  it("omits credentials, bodies, query values and URL user information", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("response-secret", {
        headers: {
          "Set-Cookie": "cookie-secret",
          "X-Request-Id": requestIds[0],
        },
      })
    );
    await aihubFetch(
      new Headers({ Cookie: "incoming-cookie-secret" }),
      "https://user-secret:password-secret@api.aihubproduction.com/token-secret?token=query-secret",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer jwt-secret",
          "X-API-Key": "api-key-secret",
          "X-User-Identity": "assertion-secret",
          "X-AIHUB-Client-Secret": "bff-secret",
        },
        body: JSON.stringify({
          email: "email-secret",
          password: "body-secret",
        }),
      }
    );
    expect(JSON.stringify(records())).not.toContain("secret");
    expect(records()[0].upstream_origin).toBe(upstream);
  });

  it("preserves the response when the log sink throws", async () => {
    vi.mocked(console.info).mockImplementation(() => {
      throw new Error("log sink unavailable");
    });
    const response = new Response();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    await expect(aihubFetch(new Headers(), upstream)).resolves.toBe(response);
  });

  it("correlates the login redirect with AIHUB's rejected-credentials request", async () => {
    vi.stubEnv("AIHUB_BASE_URL", upstream);
    vi.stubEnv("CUSTOMER_WEB_ORIGIN", origin);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        { error: { code: "AUTH_CREDENTIALS_INVALID" } },
        { status: 401, headers: { "X-Request-Id": requestIds[0] } }
      )
    );
    const response = await login(
      new Request(`${origin}/app/api/auth/login`, {
        method: "POST",
        headers: { Origin: origin, "X-Real-IP": "198.51.100.10" },
        body: new URLSearchParams({
          email: "user@example.com",
          password: "wrong",
        }),
      })
    );

    expect(response.status).toBe(303);
    expect(records()[0]).toMatchObject({
      aihub_request_id: requestIds[0],
      visitor_ip: "198.51.100.10",
      status: 401,
    });
  });

  it("records both exchanges and both protected attempts during a 401 refresh", async () => {
    vi.stubEnv("AIHUB_BASE_URL", upstream);
    const session = { data: { access_token: "jwt-secret", expires_in: 300 } };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json(session, { headers: { "X-Request-Id": requestIds[0] } })
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 401,
          headers: { "X-Request-Id": requestIds[1] },
        })
      )
      .mockResolvedValueOnce(
        Response.json(session, { headers: { "X-Request-Id": requestIds[2] } })
      )
      .mockResolvedValueOnce(
        new Response("ok", { headers: { "X-Request-Id": requestIds[3] } })
      );
    const request = new Request(`${origin}/app/api/account`, {
      headers: { "X-Real-IP": "198.51.100.10" },
    });

    const response = await authenticatedAihubFetch(
      request,
      token,
      "/v1/account"
    );

    expect(response.status).toBe(200);
    expect(records().map((record) => record.aihub_request_id)).toEqual(
      requestIds
    );
    expect(new Set(records().map((record) => record.bff_request_id)).size).toBe(
      1
    );
    expect(
      records().every((record) => record.visitor_ip === "198.51.100.10")
    ).toBe(true);
  });

  it("records each exchange attempt when an older API rejects the proof-key field", async () => {
    vi.stubEnv("AIHUB_BASE_URL", upstream);
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(null, {
          status: 400,
          headers: { "X-Request-Id": requestIds[0] },
        })
      )
      .mockResolvedValueOnce(
        Response.json(
          { data: { access_token: "jwt-secret", expires_in: 300 } },
          {
            headers: { "X-Request-Id": requestIds[1] },
          }
        )
      );
    await getCurrentWebSession(
      token,
      "198.51.100.10",
      {
        kty: "EC",
        crv: "P-256",
        x: "x".repeat(43),
        y: "y".repeat(43),
      },
      new Headers({ "X-Real-IP": "198.51.100.10" })
    );

    expect(records().map((record) => record.aihub_request_id)).toEqual(
      requestIds.slice(0, 2)
    );
    expect(new Set(records().map((record) => record.bff_request_id)).size).toBe(
      1
    );
  });
});
