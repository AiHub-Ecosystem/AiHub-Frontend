import { describe, expect, it } from "vitest";

import {
  createMessageId,
  isInboundType,
  makeEnvelope,
  parseEnvelope,
} from "../../embed/writing-micro/src/protocol.js";

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    protocol: "wispace-micro",
    version: 1,
    type: "init",
    message_id: "11111111-1111-4111-8111-111111111111",
    revision: 0,
    payload: {},
    ...overrides,
  };
}

describe("wispace-micro envelope parsing", () => {
  it("accepts a valid version 1 envelope", () => {
    const parsed = parseEnvelope(envelope());
    expect(parsed.kind).toBe("ok");
    if (parsed.kind === "ok") {
      expect(parsed.message.type).toBe("init");
      expect(parsed.message.revision).toBe(0);
    }
  });

  it("answers a version other than 1 as unsupported", () => {
    expect(parseEnvelope(envelope({ version: 2 }))).toEqual({
      kind: "unsupported_version",
      messageId: "11111111-1111-4111-8111-111111111111",
      revision: 0,
    });
  });

  it("drops a wrong protocol silently", () => {
    expect(parseEnvelope(envelope({ protocol: "other" })).kind).toBe("drop");
  });

  it("drops envelopes over 256 KiB", () => {
    const big = envelope({ payload: { blob: "x".repeat(300 * 1024) } });
    expect(parseEnvelope(big).kind).toBe("drop");
  });

  it("drops missing message_id, bad revision, and non-object payload", () => {
    expect(parseEnvelope(envelope({ message_id: "" })).kind).toBe("drop");
    expect(parseEnvelope(envelope({ revision: -1 })).kind).toBe("drop");
    expect(parseEnvelope(envelope({ revision: 1.5 })).kind).toBe("drop");
    expect(parseEnvelope(envelope({ payload: [] })).kind).toBe("drop");
    expect(parseEnvelope("nope").kind).toBe("drop");
    expect(parseEnvelope(null).kind).toBe("drop");
  });

  it("knows inbound types and rejects unknown ones", () => {
    expect(isInboundType("init")).toBe(true);
    expect(isInboundType("grade.result")).toBe(true);
    expect(isInboundType("attempt.submit.result")).toBe(true);
    expect(isInboundType("error")).toBe(true);
    expect(isInboundType("bogus")).toBe(false);
  });
});

describe("envelope creation", () => {
  it("builds a version 1 envelope with a fresh UUID message_id", () => {
    const first = makeEnvelope("ready", {}, 0);
    const second = makeEnvelope("resize", { width: 1, height: 2 }, 3, "corr-1");
    expect(first.protocol).toBe("wispace-micro");
    expect(first.version).toBe(1);
    expect(first.message_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.message_id).not.toBe(second.message_id);
    expect(first.correlation_id).toBeUndefined();
    expect(second).toMatchObject({
      type: "resize",
      correlation_id: "corr-1",
      revision: 3,
    });
  });

  it("creates distinct UUID idempotency keys", () => {
    expect(createMessageId()).not.toBe(createMessageId());
    expect(createMessageId()).toMatch(/^[0-9a-f-]{36}$/);
  });
});
