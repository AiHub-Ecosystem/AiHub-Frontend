import { describe, expect, it } from "vitest";
import { catalogEndpoint } from "@/data/console-catalog";
import { requestCode } from "@/lib/playground-code";
import { paramProblem } from "@/lib/playground-params";
import { buildRelayRequest, relayCurl } from "@/lib/playground-relay";

const UUID = "11111111-2222-4333-8444-555555555555";

function build(
  endpointId: string,
  values: Record<string, string> = {},
  body?: string
) {
  const built = buildRelayRequest({
    endpointId,
    environment: "sandbox",
    values,
    body,
  });
  if (!built.ok) throw new Error("expected a request");
  return built.request;
}

const grade = build(
  "cham-chua.writing.task2-grade",
  { "X-User-Identity": "u1", "Idempotency-Key": UUID },
  '{"essay":"it\'s \\"ok\\"","draft":false,"note":null,"tags":[]}'
);

describe("requestCode", () => {
  it("keeps the runnable curl", () => {
    expect(requestCode("curl", grade, UUID)).toBe(relayCurl(grade));
  });

  it("reads the key from the environment in every language", () => {
    expect(requestCode("node", grade, UUID)).toContain(
      '"X-API-Key": process.env.API_KEY'
    );
    expect(requestCode("python", grade, UUID)).toContain(
      '"X-API-Key": os.environ["API_KEY"]'
    );
  });

  it("makes a new Idempotency-Key per call, but keeps a typed one", () => {
    for (const language of ["node", "python"] as const) {
      expect(requestCode(language, grade, UUID)).not.toContain(UUID);
      expect(requestCode(language, grade, "another")).toContain(UUID);
    }
    expect(requestCode("node", grade, UUID)).toContain("crypto.randomUUID()");
    expect(requestCode("python", grade, UUID)).toContain("import uuid");
  });

  it("writes Node code that parses", () => {
    for (const request of [
      grade,
      build("kho-de.reading.tests"),
      build("kho-de.speaking.questions"),
      build(
        "cham-chua.speaking.question-grade",
        { "X-User-Identity": "u1" },
        '{"part":1}'
      ),
    ]) {
      const code = requestCode("node", request, UUID);
      expect(() => new Function(`return async () => {${code}}`)).not.toThrow();
    }
  });

  it("writes JSON values as Python ones", () => {
    const code = requestCode("python", grade, UUID);
    expect(code).toContain('"draft": False');
    expect(code).toContain('"note": None');
    expect(code).toContain('"tags": []');
    expect(code).toContain("timeout=130");
  });

  it("uploads the sample audio as a file", () => {
    const request = build(
      "cham-chua.speaking.question-grade",
      { "X-User-Identity": "u1" },
      '{"part":1}'
    );
    expect(requestCode("node", request, UUID)).toContain("form.append(");
    expect(requestCode("python", request, UUID)).toContain('files={"audio":');
  });

  it("reads a file of the caller's own from disk", () => {
    const built = buildRelayRequest({
      endpointId: "cham-chua.speaking.question-grade",
      environment: "production",
      values: { "X-User-Identity": "u1" },
      body: '{"part":1}',
      fileName: "answer.mp3",
    });
    if (!built.ok) throw new Error("expected a request");
    expect(requestCode("node", built.request, UUID)).toContain(
      'openAsBlob("answer.mp3")'
    );
    expect(requestCode("python", built.request, UUID)).toContain(
      'open("answer.mp3", "rb")'
    );
  });

  it("sends no key to an endpoint that takes none", () => {
    const request = build("kho-de.speaking.questions");
    for (const language of ["curl", "node", "python"] as const)
      expect(requestCode(language, request, UUID)).not.toContain("API_KEY");
  });
});

describe("paramProblem", () => {
  const param = (endpointId: string, name: string) =>
    catalogEndpoint(endpointId)!.params.find((item) => item.name === name)!;

  it("accepts a test id from 1 to the largest integer", () => {
    const id = param("kho-de.reading.test", "id");
    for (const value of ["1", " 2 ", "2147483647"])
      expect(paramProblem(id, value), value).toBeNull();
    for (const value of ["0", "2147483648", "1.5", "-1", "abc", "1e2"])
      expect(paramProblem(id, value), value).toContain("từ 1 đến 2147483647");
  });

  it("asks for a required id, but not for a UUID it can make", () => {
    expect(paramProblem(param("kho-de.reading.test", "id"), "")).toBe(
      "Nhập id."
    );
    expect(
      paramProblem(
        param("cham-chua.writing.task2-grade", "Idempotency-Key"),
        ""
      )
    ).toBeNull();
  });

  it("accepts only the listed parts", () => {
    const part = param("kho-de.speaking.questions", "part");
    expect(paramProblem(part, "3")).toBeNull();
    expect(paramProblem(part, "4")).toContain("1, 2, 3");
  });
});
