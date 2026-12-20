import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  generateSigningSecret,
  maskSigningSecret,
  parseSignatureHeader,
  signWebhookPayload,
  verifyWebhookSignature,
} from "@/lib/webhook-signature";
import { validateCallbackUrl } from "@/lib/webhook-callback";

const secret = "whsec_test_secret";
const rawBody = '{"event":"job.succeeded","job_id":"job_1"}';
const t = 1_765_180_800;

describe("webhook signature", () => {
  it("signs t.raw_body with HMAC-SHA256 hex as the grader does", () => {
    const expected = createHmac("sha256", secret)
      .update(`${t}.${rawBody}`)
      .digest("hex");
    expect(signWebhookPayload(secret, t, rawBody)).toBe(
      `t=${t},v1=${expected}`
    );
  });

  it("accepts its own signature inside the 300 s window", () => {
    const header = signWebhookPayload(secret, t, rawBody);
    expect(
      verifyWebhookSignature({ header, rawBody, secret, nowSeconds: t + 300 })
    ).toEqual({ ok: true });
  });

  it("rejects a stale or future timestamp", () => {
    const header = signWebhookPayload(secret, t, rawBody);
    for (const nowSeconds of [t + 301, t - 301])
      expect(
        verifyWebhookSignature({ header, rawBody, secret, nowSeconds })
      ).toEqual({
        ok: false,
        reason: "timestamp_out_of_tolerance",
      });
  });

  it("rejects a changed body, a wrong secret and a malformed header", () => {
    const header = signWebhookPayload(secret, t, rawBody);
    expect(
      verifyWebhookSignature({
        header,
        rawBody: `${rawBody} `,
        secret,
        nowSeconds: t,
      }).ok
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        header,
        rawBody,
        secret: "whsec_other",
        nowSeconds: t,
      }).ok
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        header: "v1=abc",
        rawBody,
        secret,
        nowSeconds: t,
      })
    ).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(parseSignatureHeader(`t=${t},v1=${"0".repeat(63)}`)).toBeNull();
  });

  it("issues prefixed secrets and masks all but the last four characters", () => {
    const issued = generateSigningSecret();
    expect(issued).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(generateSigningSecret()).not.toBe(issued);
    expect(maskSigningSecret("whsec_abcdefgh1234")).toBe("whsec_••••••••1234");
  });
});

describe("validateCallbackUrl", () => {
  it("accepts an https URL", () => {
    expect(validateCallbackUrl(" https://api.example.edu.vn/hooks ")).toEqual({
      url: "https://api.example.edu.vn/hooks",
    });
  });

  it.each([
    ["", "empty"],
    ["http://api.example.edu.vn/hooks", "not_https"],
    ["https://user:pass@example.edu.vn/hooks", "has_credentials"],
    ["not a url", "invalid"],
    [`https://example.edu.vn/${"a".repeat(2000)}`, "too_long"],
  ])("rejects %s as %s", (value, problem) => {
    expect(validateCallbackUrl(value)).toEqual({ problem });
  });
});
