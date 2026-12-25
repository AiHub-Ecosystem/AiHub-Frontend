import { describe, expect, it } from "vitest";
import {
  CATALOG_GROUPS,
  callablePages,
  catalogEndpoint,
  catalogPage,
  isCallable,
} from "@/data/console-catalog";
import {
  buildRelayRequest,
  isPlausibleApiKey,
  readCappedText,
  relayCurl,
} from "@/lib/playground-relay";
import contract from "@/data/aihub-contract/openapi.json";

const build = (
  endpointId: unknown,
  values: Record<string, unknown> = {},
  extra: { environment?: unknown; body?: unknown } = {}
) =>
  buildRelayRequest({
    endpointId,
    environment: extra.environment ?? "sandbox",
    values,
    body: extra.body,
  });

describe("catalog", () => {
  it("has the three product groups with the skills each one covers", () => {
    const shape = Object.fromEntries(
      CATALOG_GROUPS.map((group) => [
        group.slug,
        group.pages.map((page) => page.skill),
      ])
    );
    expect(shape).toEqual({
      "kho-de": ["writing", "speaking", "reading", "listening"],
      "cham-chua": ["writing", "speaking"],
      "bai-tap": ["writing", "speaking"],
    });
    expect(CATALOG_GROUPS.map((group) => group.title)).toEqual([
      "Kho đề IELTS",
      "Chấm chữa IELTS",
      "Bài tập IELTS",
    ]);
  });

  it("marks Bài tập Speaking as coming soon, with nothing to call", () => {
    const page = catalogPage("bai-tap", "speaking")!;
    expect(page.status).toBe("soon");
    expect(page.endpoints).toEqual([]);
  });

  it("gives every endpoint a unique id", () => {
    const ids = CATALOG_GROUPS.flatMap((group) =>
      group.pages.flatMap((page) => page.endpoints.map((item) => item.id))
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("only lists a public endpoint that the pinned contract defines", () => {
    const paths = Object.keys(contract.paths);
    for (const group of CATALOG_GROUPS)
      for (const page of group.pages)
        for (const endpoint of page.endpoints)
          if (endpoint.availability === "public")
            expect(paths, endpoint.path).toContain(endpoint.path);
  });

  it("does not offer internal, planned or multipart endpoints to run", () => {
    expect(isCallable(catalogEndpoint("bai-tap.writing.micro")!)).toBe(false);
    expect(isCallable(catalogEndpoint("cham-chua.speaking.grading")!)).toBe(
      false
    );
    expect(isCallable(catalogEndpoint("cham-chua.writing.task2-grade")!)).toBe(
      true
    );
    expect(
      callablePages().map((page) => `${page.group}/${page.skill}`)
    ).toEqual([
      "kho-de/writing",
      "kho-de/speaking",
      "kho-de/reading",
      "kho-de/listening",
      "cham-chua/writing",
      "cham-chua/speaking",
    ]);
  });
});

describe("buildRelayRequest", () => {
  it("builds a GET with its query on the pinned Sandbox host", () => {
    const result = build("kho-de.reading.tests", { limit: "5", cursor: "" });
    expect(result).toMatchObject({
      ok: true,
      request: {
        method: "GET",
        url: "https://sandbox.aihubproduction.com/v2/ielts/reading/tests?limit=5",
        body: undefined,
      },
    });
  });

  it("uses the Production host only when Production is chosen", () => {
    const result = build(
      "kho-de.speaking.questions",
      { part: "2" },
      { environment: "production" }
    );
    expect(result).toMatchObject({
      ok: true,
      request: {
        url: "https://api.aihubproduction.com/v1/ielts/speaking/questions?part=2",
      },
    });
  });

  it("fills and encodes a path parameter", () => {
    const result = build("kho-de.listening.test", { id: "abc-123" });
    expect(result).toMatchObject({
      ok: true,
      request: {
        url: "https://sandbox.aihubproduction.com/v2/ielts/listening/tests/abc-123",
      },
    });
  });

  it("refuses a path parameter that tries to leave its segment", () => {
    for (const id of ["../../v1/me", "a/b", "a b", "a?x=1", "a#b", "%2e%2e"])
      expect(build("kho-de.reading.test", { id }), id).toEqual({
        ok: false,
        reason: "INVALID_PARAMETER",
      });
  });

  it("requires a required path parameter", () => {
    expect(build("kho-de.reading.test", { id: " " })).toEqual({
      ok: false,
      reason: "INVALID_PARAMETER",
    });
  });

  it("refuses a query value that could add parameters", () => {
    expect(build("kho-de.reading.tests", { limit: "5&admin=1" })).toEqual({
      ok: false,
      reason: "INVALID_PARAMETER",
    });
  });

  it("ignores values for parameters the endpoint does not declare", () => {
    const result = build("kho-de.reading.tests", { limit: "5", evil: "1" });
    expect(result.ok && result.request.url).not.toContain("evil");
  });

  it("sends a JSON body re-serialised, with the declared headers", () => {
    const result = build(
      "cham-chua.writing.task2-grade",
      {
        "Idempotency-Key": "11111111-2222-4333-8444-555555555555",
        "X-User-Identity": "test-user-1",
      },
      { body: '{ "essay": "x" }' }
    );
    expect(result).toMatchObject({
      ok: true,
      request: {
        method: "POST",
        body: '{"essay":"x"}',
        headers: {
          "Idempotency-Key": "11111111-2222-4333-8444-555555555555",
          "X-User-Identity": "test-user-1",
          "Content-Type": "application/json",
        },
      },
    });
  });

  it("refuses a JSON body that is invalid, missing or too large", () => {
    const values = {
      "Idempotency-Key": "11111111-2222-4333-8444-555555555555",
      "X-User-Identity": "u",
    };
    for (const body of ["{oops", undefined, 5, "x".repeat(200_001)])
      expect(
        build("cham-chua.writing.task2-grade", values, { body }),
        String(body).slice(0, 10)
      ).toEqual({ ok: false, reason: "INVALID_BODY" });
  });

  it("refuses unknown endpoints, raw paths and an unknown environment", () => {
    expect(build("nope")).toEqual({ ok: false, reason: "UNKNOWN_ENDPOINT" });
    expect(build("/v1/me")).toEqual({ ok: false, reason: "UNKNOWN_ENDPOINT" });
    expect(build(undefined)).toEqual({
      ok: false,
      reason: "UNKNOWN_ENDPOINT",
    });
    expect(
      build("kho-de.reading.tests", {}, { environment: "staging" })
    ).toEqual({ ok: false, reason: "INVALID_ENVIRONMENT" });
  });

  it("refuses endpoints that cannot be called with an API key", () => {
    expect(build("bai-tap.writing.micro")).toEqual({
      ok: false,
      reason: "ENDPOINT_NOT_CALLABLE",
    });
    expect(build("cham-chua.speaking.grading")).toEqual({
      ok: false,
      reason: "ENDPOINT_NOT_CALLABLE",
    });
  });
});

describe("isPlausibleApiKey", () => {
  it("accepts one header-safe token and nothing else", () => {
    expect(isPlausibleApiKey("aihub_sandbox_abc123")).toBe(true);
    for (const value of ["", "a b", "a\nb", "é", "x".repeat(513), 5, null])
      expect(isPlausibleApiKey(value), String(value)).toBe(false);
  });
});

describe("relayCurl", () => {
  it("writes the key as a variable and never the key", () => {
    const built = build(
      "cham-chua.writing.task2-grade",
      {
        "Idempotency-Key": "11111111-2222-4333-8444-555555555555",
        "X-User-Identity": "test-user-1",
      },
      { body: '{"essay":"it\'s"}' }
    );
    if (!built.ok) throw new Error("expected a request");
    const curl = relayCurl(built.request);
    expect(curl).toContain('X-API-Key: \'"$API_KEY"');
    expect(curl).toContain(
      "--request POST 'https://sandbox.aihubproduction.com/v1/ielts/writing/task2/grade'"
    );
    expect(curl).toContain(`'{"essay":"it'\\''s"}'`);
  });

  it("leaves the key header out only for an endpoint that takes no key", () => {
    const built = build("kho-de.speaking.questions");
    if (!built.ok) throw new Error("expected a request");
    expect(relayCurl(built.request)).not.toContain("X-API-Key");
  });
});

describe("readCappedText", () => {
  it("returns a small response whole", async () => {
    expect(await readCappedText(new Response("hello"), 100)).toEqual({
      text: "hello",
      truncated: false,
    });
  });

  it("stops at the cap and says so", async () => {
    const result = await readCappedText(new Response("x".repeat(1000)), 100);
    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(100);
  });
});
