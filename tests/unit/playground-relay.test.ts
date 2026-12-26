import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import {
  CATALOG_GROUPS,
  callablePages,
  catalogEndpoint,
  catalogPage,
  isCallable,
  type CatalogEndpoint,
} from "@/data/console-catalog";
import {
  buildRelayRequest,
  isPlausibleApiKey,
  readCappedText,
  relayCurl,
} from "@/lib/playground-relay";
import { PUBLISHED_SAMPLE_ANSWER_URL } from "@/data/speaking-question";

type Operation = {
  parameters?: {
    $ref?: string;
    name: string;
    in: string;
    required?: boolean;
  }[];
  requestBody?: { content: Record<string, { schema: object }> };
};
// Read, not imported: TypeScript would infer a type for all 1.2 MB of it.
const contract = JSON.parse(
  readFileSync("data/aihub-contract/openapi-v2.json", "utf8")
) as {
  paths: Record<string, Record<string, Operation>>;
  components: { parameters?: Record<string, Operation["parameters"]> };
};
const operationOf = (endpoint: CatalogEndpoint) =>
  contract.paths[endpoint.path]?.[endpoint.method.toLowerCase()];
const allEndpoints = CATALOG_GROUPS.flatMap((group) =>
  group.pages.flatMap((page) => page.endpoints)
);

const build = (
  endpointId: unknown,
  values: Record<string, unknown> = {},
  extra: { environment?: unknown; body?: unknown; fileName?: string } = {}
) =>
  buildRelayRequest({
    endpointId,
    environment: extra.environment ?? "sandbox",
    values,
    body: extra.body,
    fileName: extra.fileName,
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

  it("only lists /v2 operations that the pinned contract defines", () => {
    for (const endpoint of allEndpoints) {
      expect(endpoint.path).toMatch(/^\/v2\//);
      expect(
        operationOf(endpoint),
        `${endpoint.method} ${endpoint.path}`
      ).toBeDefined();
    }
  });

  it("asks for every parameter the contract requires", () => {
    for (const endpoint of allEndpoints) {
      const required = (operationOf(endpoint).parameters ?? [])
        .map((item) =>
          item.$ref
            ? (item.$ref
                .slice(2)
                .split("/")
                .reduce<unknown>(
                  (value, key) => (value as Record<string, unknown>)[key],
                  contract
                ) as typeof item)
            : item
        )
        .filter((item) => item.required)
        .map((item) => item.name);
      const offered = endpoint.params
        .filter((param) => param.required)
        .map((param) => param.name);
      expect(offered, endpoint.id).toEqual(expect.arrayContaining(required));
    }
  });

  it("offers a sample body the contract accepts", () => {
    const ajv = new Ajv({ strict: false, validateFormats: false });
    const withBody = allEndpoints.filter((endpoint) => endpoint.body);
    expect(withBody).toHaveLength(6);
    for (const endpoint of withBody) {
      const body = endpoint.body!;
      const { schema } =
        operationOf(endpoint).requestBody!.content[
          body.kind === "json" ? "application/json" : "multipart/form-data"
        ];
      const sample =
        body.kind === "json"
          ? body.sample
          : { ...(body.sample as object), [body.file.field]: "(file)" };
      const validate = ajv.compile({
        ...schema,
        components: contract.components,
      });
      expect(
        validate(sample),
        `${endpoint.id}: ${ajv.errorsText(validate.errors)}`
      ).toBe(true);
    }
  });

  it("does not offer an internal or planned endpoint to run", () => {
    const endpoint = catalogEndpoint("cham-chua.writing.task2-grade")!;
    expect(isCallable(endpoint)).toBe(true);
    for (const availability of ["internal", "planned"] as const)
      expect(isCallable({ ...endpoint, availability })).toBe(false);
    expect(
      callablePages().map((page) => `${page.group}/${page.skill}`)
    ).toEqual([
      "kho-de/writing",
      "kho-de/speaking",
      "kho-de/reading",
      "kho-de/listening",
      "cham-chua/writing",
      "cham-chua/speaking",
      "bai-tap/writing",
    ]);
  });
});

describe("buildRelayRequest", () => {
  it("builds a GET with its query on the pinned Sandbox host", () => {
    const result = build("kho-de.speaking.questions", { part: "2" });
    expect(result).toMatchObject({
      ok: true,
      request: {
        method: "GET",
        url: "https://sandbox.aihubproduction.com/v2/ielts/speaking/questions?part=2",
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
        url: "https://api.aihubproduction.com/v2/ielts/speaking/questions?part=2",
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
    expect(build("kho-de.speaking.questions", { part: "2&admin=1" })).toEqual({
      ok: false,
      reason: "INVALID_PARAMETER",
    });
  });

  it("ignores values for parameters the endpoint does not declare", () => {
    // AIHUB ignores `limit` on a random list, so the Console does not send it.
    const result = build("kho-de.reading.tests", { limit: "5", evil: "1" });
    expect(result.ok && result.request.url).toBe(
      "https://sandbox.aihubproduction.com/v2/ielts/reading/tests"
    );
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

  it("builds Speaking as form fields plus the catalog's own file", () => {
    const result = build(
      "cham-chua.speaking.question-grade",
      { "X-User-Identity": "u" },
      { body: '{"part":1,"question_id":"q"}' }
    );
    expect(result).toMatchObject({
      ok: true,
      request: {
        url: "https://sandbox.aihubproduction.com/v2/ielts/speaking/questions/grade",
        body: undefined,
        form: {
          fields: [
            ["part", "1"],
            ["question_id", "q"],
          ],
          file: { field: "audio", url: PUBLISHED_SAMPLE_ANSWER_URL },
        },
      },
    });
    // The sender writes the multipart boundary itself.
    expect(result.ok && result.request.headers).not.toHaveProperty(
      "Content-Type"
    );
  });

  it("refuses form fields that are nested, or that replace the file", () => {
    for (const body of ['{"audio":"x"}', '{"a":{"b":1}}', "[1]", '"x"', "null"])
      expect(
        build(
          "cham-chua.speaking.question-grade",
          { "X-User-Identity": "u" },
          { body }
        ),
        body
      ).toEqual({ ok: false, reason: "INVALID_BODY" });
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
      "--request POST 'https://sandbox.aihubproduction.com/v2/ielts/writing/task2/grade'"
    );
    expect(curl).toContain(`'{"essay":"it'\\''s"}'`);
  });

  it("downloads the sample audio, then uploads it with literal fields", () => {
    const built = build(
      "cham-chua.speaking.question-grade",
      { "X-User-Identity": "u" },
      { body: '{"part":1,"prompt_text":"@it\'s"}' }
    );
    if (!built.ok) throw new Error("expected a request");
    const curl = relayCurl(built.request);
    expect(curl.split("\n")[0]).toBe(
      `curl --fail --silent --show-error --output 'eduai-sample-answer.webm' '${PUBLISHED_SAMPLE_ANSWER_URL}' && \\`
    );
    expect(curl).toContain("--form 'audio=@eduai-sample-answer.webm'");
    // --form would read a leading @ as a file on the holder's machine.
    expect(curl).toContain("--form-string 'prompt_text=@it'\\''s'");
    expect(curl).toContain('X-API-Key: \'"$API_KEY"');
    expect(curl).not.toContain("Content-Type");
  });

  it("reads the caller's own file, whatever its name", () => {
    for (const [fileName, argument] of [
      ["answer.mp3", "--form 'audio=@answer.mp3'"],
      ['it\'s; a "take".mp3', `--form 'audio=@"it'\\''s; a \\"take\\".mp3"'`],
    ]) {
      const built = build(
        "cham-chua.speaking.question-grade",
        { "X-User-Identity": "u" },
        { body: '{"part":1}', fileName }
      );
      if (!built.ok) throw new Error("expected a request");
      const curl = relayCurl(built.request);
      expect(curl).toContain(argument);
      expect(curl).not.toContain("--output");
    }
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
