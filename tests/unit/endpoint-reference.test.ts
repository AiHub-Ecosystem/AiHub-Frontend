import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import { CATALOG_GROUPS, isCallable } from "@/data/console-catalog";
import {
  endpointErrors,
  responseFields,
  sampleResponses,
} from "@/data/endpoint-reference";
import { ERROR_GUIDE, errorGuide } from "@/data/error-guide";

type Node = Record<string, unknown>;
// Read, not imported: TypeScript would infer a type for all 1.2 MB of it.
const contract = JSON.parse(
  readFileSync("data/aihub-contract/openapi-v2.json", "utf8")
) as { paths: Record<string, Record<string, Node>> } & Node;
const ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false });
ajv.addSchema(contract, "v2");

function resolve(node: Node): Node {
  if (typeof node.$ref !== "string") return node;
  const target = node.$ref
    .slice(2)
    .split("/")
    .reduce<unknown>(
      (value, key) =>
        (value as Node)[key.replaceAll("~1", "/").replaceAll("~0", "~")],
      contract
    );
  return resolve(target as Node);
}

/** The schemas one property name leads to, through arrays and unions. */
function step(schemas: Node[], name: string): Node[] {
  return expand(schemas).flatMap((schema) => {
    const next = (schema.properties as Record<string, Node> | undefined)?.[
      name
    ];
    return next ? [next] : [];
  });
}

function expand(schemas: Node[]): Node[] {
  return schemas.map(resolve).flatMap((schema) => {
    const unions = (["anyOf", "oneOf", "allOf"] as const).flatMap(
      (key) => (schema[key] as Node[] | undefined) ?? []
    );
    return [schema, ...(unions.length ? expand(unions) : [])];
  });
}

const endpoints = CATALOG_GROUPS.flatMap((group) => group.pages)
  .flatMap((page) => page.endpoints)
  .filter(isCallable)
  .map((endpoint) => [endpoint.id, endpoint] as const);

const responsesOf = (path: string, method: string) =>
  contract.paths[path][method.toLowerCase()].responses as Record<string, Node>;

function schemaOf(response: Node) {
  const content = resolve(response).content as Record<string, { schema: Node }>;
  return content["application/json"].schema;
}

describe("endpoint reference", () => {
  it.each(endpoints)("lists only fields %s returns", (_id, endpoint) => {
    const root = schemaOf(responsesOf(endpoint.path, endpoint.method)[200]);
    const rows = responseFields(endpoint);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      let schemas: Node[] = [root];
      for (const part of row.path.split(".")) {
        schemas = step(schemas, part.replace("[]", ""));
        expect(schemas.length, row.path).toBeGreaterThan(0);
        if (part.endsWith("[]")) {
          schemas = expand(schemas).flatMap((schema) =>
            schema.items ? [schema.items as Node] : []
          );
          expect(schemas.length, `${row.path} is a list`).toBeGreaterThan(0);
        }
      }
      if (row.path.endsWith("[]")) continue;
      const types = expand(schemas).flatMap((schema) => schema.type ?? []);
      for (const type of row.type.split(" | "))
        expect(types, row.path).toContain(type);
    }
  });

  it.each(endpoints)("lists only errors %s documents", (_id, endpoint) => {
    const responses = responsesOf(endpoint.path, endpoint.method);
    for (const code of endpointErrors(endpoint)) {
      const response = responses[ERROR_GUIDE[code].status];
      expect(response, code).toBeDefined();
      expect(JSON.stringify(resolve(response)), code).toContain(code);
    }
  });

  it.each(endpoints)("shows samples %s could return", (_id, endpoint) => {
    const responses = responsesOf(endpoint.path, endpoint.method);
    const samples = sampleResponses(endpoint);
    expect(samples[0].status).toBe(200);
    expect(new Set(samples.map((item) => item.status)).size).toBe(
      samples.length
    );
    for (const sample of samples) {
      const escaped = endpoint.path.replaceAll("/", "~1");
      const response = responses[sample.status];
      const pointer =
        (response.$ref as string | undefined) ??
        `#/paths/${escaped}/${endpoint.method.toLowerCase()}/responses/${sample.status}`;
      const validate = ajv.getSchema(
        `v2${pointer}/content/application~1json/schema`
      )!;
      expect(
        validate(sample.body),
        `${sample.status}: ${ajv.errorsText(validate.errors)}`
      ).toBe(true);
    }
  });

  it("has no guide for a code it does not know", () => {
    expect(errorGuide("SOMETHING_NEW")).toBeNull();
    expect(errorGuide("toString")).toBeNull();
    expect(errorGuide(null)).toBeNull();
  });
});
