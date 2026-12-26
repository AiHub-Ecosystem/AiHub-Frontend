import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import { EXERCISE_TYPE_LABELS } from "@/data/aiwriting";
import { CATALOG_GROUPS, isCallable } from "@/data/console-catalog";
import { sandboxAnswer } from "@/data/sandbox-samples";

const contract = JSON.parse(
  readFileSync("data/aihub-contract/openapi-v2.json", "utf8")
);
const ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false });
ajv.addSchema(contract, "v2");

const escape = (value: string) =>
  value.replaceAll("~", "~0").replaceAll("/", "~1");

function errors(path: string, method: string, status: number, body: unknown) {
  let pointer = `#/paths/${escape(path)}/${method.toLowerCase()}/responses/${status}`;
  const response = contract.paths[path][method.toLowerCase()].responses[status];
  if (response.$ref) pointer = response.$ref;
  const validate = ajv.getSchema(
    `v2${pointer}/content/application~1json/schema`
  );
  if (!validate) throw new Error(`no schema for ${pointer}`);
  return validate(body) ? [] : validate.errors;
}

const endpoints = CATALOG_GROUPS.flatMap((group) => group.pages)
  .flatMap((page) => page.endpoints)
  .filter(isCallable);
const REQUEST_ID = "req_01MA8YF8R032H8YJP4QWQQZ995";
const now = new Date("2026-12-26T00:00:00Z");

describe("Sandbox samples", () => {
  it.each(endpoints.map((endpoint) => [endpoint.id, endpoint] as const))(
    "answers %s in the pinned /v2 shape",
    (_id, endpoint) => {
      const answer = sandboxAnswer(endpoint, { id: "1" }, REQUEST_ID, now);
      expect(answer?.status).toBe(200);
      expect(
        errors(endpoint.path, endpoint.method, 200, JSON.parse(answer!.body))
      ).toEqual([]);
    }
  );

  it.each(Object.keys(EXERCISE_TYPE_LABELS))(
    "answers exercise_type %s in the pinned /v2 shape",
    (type) => {
      const endpoint = endpoints.find(
        (item) => item.id === "bai-tap.writing.micro"
      )!;
      const answer = sandboxAnswer(
        endpoint,
        {},
        REQUEST_ID,
        now,
        JSON.stringify({ exercise_type: type })
      )!;
      const body = JSON.parse(answer.body);
      expect(body.data.meta.type).toBe(type);
      expect(errors(endpoint.path, "POST", 200, body)).toEqual([]);
    }
  );

  it("answers an unknown test id with the contract's 404", () => {
    const endpoint = endpoints.find(
      (item) => item.id === "kho-de.reading.test"
    )!;
    const answer = sandboxAnswer(endpoint, { id: "999" }, REQUEST_ID, now)!;
    expect(answer.status).toBe(404);
    expect(errors(endpoint.path, "GET", 404, JSON.parse(answer.body))).toEqual(
      []
    );
  });

  it("lists one item per call, not always the same one", () => {
    const endpoint = endpoints.find(
      (item) => item.id === "kho-de.reading.tests"
    )!;
    const ids = [0, 1].map((ms) => {
      const at = new Date(now.getTime() + ms);
      const answer = sandboxAnswer(endpoint, { limit: "2" }, REQUEST_ID, at)!;
      const { tests, next_cursor } = JSON.parse(answer.body).data;
      expect(tests).toHaveLength(1);
      expect(next_cursor).toBeNull();
      return tests[0].id;
    });
    expect(ids).toEqual([1, 2]);
  });
});
