import { describe, expect, it } from "vitest";
import openapiV2 from "@/data/aihub-contract/openapi-v2.json";
import { API_CATEGORIES } from "@/data/api-products";

/** EduAI phục vụ các endpoint công khai dưới tiền tố này; provider khác có tiền tố riêng. */
const AIHUB_SERVED_SLUGS = ["scoring", "speaking"];

function endpointsFor(slug: string) {
  return API_CATEGORIES.flatMap((category) =>
    category.products
      .filter((product) => product.slug === slug)
      .flatMap((product) => product.endpoints)
  );
}

describe("API catalog paths", () => {
  it.each(AIHUB_SERVED_SLUGS)(
    "publishes %s endpoints under the public /v1/ielts/ prefix",
    (slug) => {
      const endpoints = endpointsFor(slug);
      expect(endpoints.length).toBeGreaterThan(0);
      for (const endpoint of endpoints) {
        expect(endpoint.path).toMatch(/^\/v1\/ielts\//);
      }
    }
  );

  it("publishes a Speaking questions path the demo route actually calls", () => {
    expect(endpointsFor("speaking").map((endpoint) => endpoint.path)).toContain(
      "/v1/ielts/speaking/questions?part={part}"
    );
  });
});

describe("Async grading catalog", () => {
  it("documents every /v2 endpoint it lists, and only /v2 paths", async () => {
    const { PRODUCT_DOCS } = await import("@/data/api-reference");
    const endpoints = endpointsFor("async-grading");
    expect(endpoints.map((endpoint) => endpoint.slug).sort()).toEqual(
      Object.keys(PRODUCT_DOCS["async-grading"].reference).sort()
    );
    for (const endpoint of endpoints) expect(endpoint.path).toMatch(/^\/v2\//);
  });
});

describe("Writing practice catalog", () => {
  it("lists only operations of the pinned v2 contract", () => {
    const paths: Record<string, object> = openapiV2.paths;
    const endpoints = endpointsFor("writing-practice");
    expect(endpoints.length).toBeGreaterThan(0);
    for (const { method, path } of endpoints)
      expect(paths[path], path).toHaveProperty(method.toLowerCase());
  });
});
