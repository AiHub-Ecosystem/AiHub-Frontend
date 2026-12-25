import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { aihubFetch } from "@/lib/aihub-fetch";
import { proxyWritingEmbed } from "@/lib/writing-embed-proxy";
import { readPracticeImage } from "@/lib/writing-practice-image";
import {
  openPracticeSession,
  resetPracticeSessions,
  WRITING_PRACTICE_COOKIE,
} from "@/lib/writing-practice-store";

vi.mock("@/lib/aihub-fetch", () => ({ aihubFetch: vi.fn() }));

const upstream = vi.mocked(aihubFetch);
const site = "https://customer.example";

function entry(parent?: string) {
  const query =
    parent === undefined ? "" : `?parent=${encodeURIComponent(parent)}`;
  // Behind the ingress proxy the process sees plain HTTP on a private host.
  return new Request(`http://internal:3000/app/embed/x${query}`, {
    headers: {
      host: "customer.example",
      "x-forwarded-proto": "https",
      cookie: "session=private",
      "x-demo-api-key": "private",
    },
  });
}

beforeEach(() => {
  vi.stubEnv("AIHUB_SANDBOX_BASE_URL", "https://sandbox.aihubproduction.com");
  vi.stubEnv("AIHUB_SANDBOX_WRITING_EMBED_ID", "emb_1");
  upstream.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetPracticeSessions();
});

describe("proxyWritingEmbed", () => {
  it("asks AIHUB for the entry with the server's embed id and keeps its policy", async () => {
    upstream.mockResolvedValue(
      new Response("<!doctype html>", {
        headers: {
          "Content-Type": "text/html",
          "Content-Security-Policy": `frame-ancestors ${site}`,
          "Set-Cookie": "upstream=1",
        },
      })
    );
    const response = await proxyWritingEmbed(entry(site), "sandbox", [
      "index.html",
    ]);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toBe(
      `frame-ancestors ${site}`
    );
    expect(response.headers.get("set-cookie")).toBeNull();
    const [, url, init] = upstream.mock.calls[0]!;
    expect(String(url)).toBe(
      `https://sandbox.aihubproduction.com/embed/writing-micro/v1/?e=emb_1&parent=${encodeURIComponent(site)}`
    );
    expect((init as RequestInit).headers).toBeUndefined();
  });

  it.each([
    ["another parent", "https://evil.example"],
    ["no parent", undefined],
  ])("refuses %s without asking AIHUB", async (_label, parent) => {
    const response = await proxyWritingEmbed(entry(parent), "sandbox", [
      "index.html",
    ]);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses an environment without an embed id", async () => {
    const response = await proxyWritingEmbed(entry(site), "production", [
      "index.html",
    ]);
    expect(response.status).toBe(404);
  });

  it.each([[["..", "admin"]], [["a/b"]], [["%2e%2e"]], [["a?b"]], [[""]]])(
    "never forwards the path %j",
    async (path) => {
      const response = await proxyWritingEmbed(entry(), "sandbox", path);
      expect(response.status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    }
  );

  it("forwards bundle files and hides an upstream failure", async () => {
    upstream.mockResolvedValue(new Response("boom", { status: 500 }));
    const response = await proxyWritingEmbed(entry(), "sandbox", [
      "1.1.0",
      "main.js",
    ]);
    expect(String(upstream.mock.calls[0]![1])).toBe(
      "https://sandbox.aihubproduction.com/embed/writing-micro/v1/1.1.0/main.js"
    );
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("");
  });
});

describe("readPracticeImage", () => {
  const exerciseId = "323e4567-e89b-42d3-a456-426614174000";
  const chart = "https://s3.wispace.app/ielts-task1/chart";

  function open() {
    const { token, session } = openPracticeSession(
      new Request(site),
      "00000000-0000-4000-8000-000000000001"
    );
    session.exerciseId = exerciseId;
    session.images = new Map([[1, chart]]);
    return new Request(site, {
      headers: { cookie: `${WRITING_PRACTICE_COOKIE}=${token}` },
    });
  }

  function stubChart(type: string) {
    const fetchChart = vi.fn(
      async () => new Response("bytes", { headers: { "Content-Type": type } })
    );
    vi.stubGlobal("fetch", fetchChart);
    return fetchChart;
  }

  it("serves an image of the session's own exercise", async () => {
    const fetchChart = stubChart("image/png");
    const response = await readPracticeImage(open(), exerciseId, "1");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(fetchChart).toHaveBeenCalledWith(chart, expect.anything());
  });

  it("refuses a stranger, another exercise and an unknown question", async () => {
    const fetchChart = stubChart("image/png");
    const own = open();
    const other = "423e4567-e89b-42d3-a456-426614174000";
    for (const response of [
      await readPracticeImage(new Request(site), exerciseId, "1"),
      await readPracticeImage(own, other, "1"),
      await readPracticeImage(own, exerciseId, "2"),
    ])
      expect(response.status).toBe(404);
    expect(fetchChart).not.toHaveBeenCalled();
  });

  it("never serves anything but an image under this origin", async () => {
    stubChart("image/svg+xml");
    const response = await readPracticeImage(open(), exerciseId, "1");
    expect(response.status).toBe(502);
  });
});
