import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const API_DIR = "app/api";
const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"] as const;
const PARAMS = {
  organizationId: "org_01J00000000000000000000000",
  apiKeyId: "key_01J00000000000000000000000",
  assetId: "chart_01J00000000000000000000000",
};

type Handler = (request: Request, context: unknown) => Promise<Response>;

const writeHandlers = readdirSync(API_DIR, {
  recursive: true,
  encoding: "utf8",
})
  .filter((path) => path.endsWith("route.ts"))
  .flatMap((path) => {
    const file = join(API_DIR, path);
    const source = readFileSync(file, "utf8");
    return WRITE_METHODS.filter((method) =>
      new RegExp(`export (?:async )?(?:function|const) ${method}\\b`).test(
        source
      )
    ).map((method) => ({ file, method }));
  });

beforeEach(() => {
  process.env.CUSTOMER_WEB_ORIGIN = "http://localhost:3100";
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.CUSTOMER_WEB_ORIGIN;
});

describe("write routes", () => {
  it("finds the routes it is meant to guard", () => {
    expect(writeHandlers.length).toBeGreaterThan(30);
  });

  // Reading the body first, or answering 401 or 422, would mean another check
  // refused the request and the origin was never looked at.
  it.each(writeHandlers)(
    "$method $file refuses another site before reading the body",
    async ({ file, method }) => {
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Unexpected upstream request"));
      const route = (await import(resolve(file))) as Record<string, Handler>;
      const request = new Request("http://localhost:3100/app/api/test", {
        method,
        headers: {
          "Content-Type": "application/json",
          Origin: "https://attacker.example",
        },
        body: "{}",
      });

      const response = await route[method](request, {
        params: Promise.resolve(PARAMS),
      });

      expect([400, 403]).toContain(response.status);
      expect(request.bodyUsed).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    }
  );
});
