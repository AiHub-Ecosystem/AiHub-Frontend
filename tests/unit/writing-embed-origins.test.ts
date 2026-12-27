import { describe, expect, it } from "vitest";
import {
  parseWritingEmbedOriginList,
  validWritingEmbedOrigin,
} from "@/lib/writing-embed-origins";

describe("Writing iframe origin validation", () => {
  it("enforces the contract's 1-to-2,048-character origin bound", () => {
    expect(validWritingEmbedOrigin("", "production")).toBe(false);
    expect(validWritingEmbedOrigin("x".repeat(2049), "production")).toBe(false);
  });

  it.each([
    ["https://example.com", "production", true],
    ["https://sub.example.com:8443", "sandbox", true],
    ["https://127.0.0.1:8443", "production", true],
    ["http://localhost:3000", "sandbox", true],
    ["http://localhost:3000", "production", false],
    ["https://EXAMPLE.com", "production", false],
    ["https://example.com/", "production", false],
    ["https://example.com.", "production", false],
    ["https://*.example.com", "production", false],
    ["https://example.com:443", "production", false],
    ["https://[::1]", "production", false],
    ["https://256.1.1.1", "production", false],
    ["https://01.1.1.1", "production", false],
    ["http://localhost:080", "sandbox", true],
    ["http://localhost", "sandbox", false],
  ] as const)("%s in %s -> %s", (origin, environment, expected) => {
    expect(validWritingEmbedOrigin(origin, environment)).toBe(expected);
  });

  it("requires exactly the ordered Production and Sandbox configurations", () => {
    expect(
      parseWritingEmbedOriginList({
        data: {
          origin_limit: 20,
          configurations: [
            { environment: "production", embed_id: null, origins: [] },
            { environment: "sandbox", embed_id: "embed-1", origins: [] },
          ],
        },
      })?.configurations[1].embed_id
    ).toBe("embed-1");
    expect(
      parseWritingEmbedOriginList({
        data: { origin_limit: 20, configurations: [] },
      })
    ).toBeNull();
  });
});
