import { describe, expect, it, vi } from "vitest";

import {
  canRetryAutomatically,
  errorPayload,
  frameForEvent,
  parseFrameMessage,
  reply,
} from "@/lib/writing-practice-relay";

const origin = "https://sandbox.aihubproduction.com";

function frame() {
  return { postMessage: vi.fn() };
}

describe("frameForEvent", () => {
  it("accepts only the iframe's exact origin and window", () => {
    const contentWindow = frame();
    const frames = [{ origin, contentWindow }];
    expect(
      frameForEvent({ origin, source: contentWindow as never }, frames)
    ).toBe(frames[0]);
    expect(
      frameForEvent(
        { origin: "https://evil.example", source: contentWindow as never },
        frames
      )
    ).toBeNull();
    const otherWindow = frame();
    expect(
      frameForEvent({ origin, source: otherWindow as never }, frames)
    ).toBeNull();
    expect(frameForEvent({ origin, source: null }, frames)).toBeNull();
  });
});

describe("reply", () => {
  it("posts a valid envelope to the explicit target origin", () => {
    const contentWindow = frame();
    reply(
      { origin, contentWindow: contentWindow as never },
      "init",
      { a: 1 },
      3
    );
    expect(contentWindow.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        protocol: "wispace-micro",
        version: 1,
        type: "init",
        revision: 3,
        payload: { a: 1 },
      }),
      origin
    );
  });
});

describe("parseFrameMessage", () => {
  it("drops malformed data", () => {
    expect(parseFrameMessage({ protocol: "other" }).kind).toBe("drop");
    expect(
      parseFrameMessage({
        protocol: "wispace-micro",
        version: 1,
        type: "ready",
        message_id: "m",
        revision: 0,
        payload: {},
      }).kind
    ).toBe("ok");
  });
});

describe("errors", () => {
  it("carries code, retryable and retry_after_ms", () => {
    expect(
      errorPayload({
        code: "RATE_LIMITED",
        retryable: true,
        retry_after_ms: 500,
      })
    ).toEqual({
      code: "RATE_LIMITED",
      retryable: true,
      retry_after_ms: 500,
    });
    expect(errorPayload({ code: "X" })).toMatchObject({
      retryable: false,
      retry_after_ms: null,
    });
  });

  it("never retries a session or idempotency conflict", () => {
    expect(
      canRetryAutomatically({
        code: "WRITING_SESSION_CONFLICT",
        retryable: true,
      })
    ).toBe(false);
    expect(
      canRetryAutomatically({ code: "IDEMPOTENCY_CONFLICT", retryable: true })
    ).toBe(false);
    expect(
      canRetryAutomatically({ code: "AI_SERVICE_TIMEOUT", retryable: true })
    ).toBe(true);
    expect(canRetryAutomatically({ code: "RATE_LIMITED" })).toBe(false);
  });
});
