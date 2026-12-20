import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** A receiver rejects a delivery whose timestamp is further off than this. */
export const WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 300;

export const SIGNING_SECRET_PREFIX = "whsec_";

/**
 * Published test secret: Console test deliveries are signed with this, never
 * with an Organization's own secret, so a receiver can be checked end to end.
 */
export const PREVIEW_TEST_SIGNING_SECRET = "whsec_preview_test_only";

/** `v1` is hex HMAC-SHA256 of `${t}.${rawBody}` under the signing secret. */
export function webhookSignatureV1(
  secret: string,
  timestampSeconds: number,
  rawBody: string
) {
  return createHmac("sha256", secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest("hex");
}

/** The `X-EduAI-Signature` header value: `t=<unix seconds>,v1=<hex>`. */
export function signWebhookPayload(
  secret: string,
  timestampSeconds: number,
  rawBody: string
) {
  return `t=${timestampSeconds},v1=${webhookSignatureV1(secret, timestampSeconds, rawBody)}`;
}

export function parseSignatureHeader(header: string) {
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, value] = part.trim().split("=", 2);
    if (key === "t" && value && /^\d{1,12}$/u.test(value))
      timestamp = Number(value);
    else if (key === "v1" && value && /^[0-9a-f]{64}$/u.test(value))
      signatures.push(value);
  }
  return timestamp === null || signatures.length === 0
    ? null
    : { timestamp, signatures };
}

export type SignatureVerification =
  | { ok: true }
  | {
      ok: false;
      reason: "malformed" | "timestamp_out_of_tolerance" | "signature_mismatch";
    };

/** What a webhook receiver should do; the Console uses it for its own checks. */
export function verifyWebhookSignature({
  header,
  rawBody,
  secret,
  nowSeconds,
  toleranceSeconds = WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
}: {
  header: string;
  rawBody: string;
  secret: string;
  nowSeconds: number;
  toleranceSeconds?: number;
}): SignatureVerification {
  const parsed = parseSignatureHeader(header);
  if (!parsed) return { ok: false, reason: "malformed" };
  if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds)
    return { ok: false, reason: "timestamp_out_of_tolerance" };
  const expected = Buffer.from(
    webhookSignatureV1(secret, parsed.timestamp, rawBody),
    "hex"
  );
  const matched = parsed.signatures.some((signature) => {
    const candidate = Buffer.from(signature, "hex");
    return (
      candidate.length === expected.length &&
      timingSafeEqual(candidate, expected)
    );
  });
  return matched ? { ok: true } : { ok: false, reason: "signature_mismatch" };
}

export function generateSigningSecret() {
  return `${SIGNING_SECRET_PREFIX}${randomBytes(32).toString("base64url")}`;
}

/** Everything but the prefix and the last four characters is hidden. */
export function maskSigningSecret(secret: string) {
  const body = secret.startsWith(SIGNING_SECRET_PREFIX)
    ? secret.slice(SIGNING_SECRET_PREFIX.length)
    : secret;
  return `${SIGNING_SECRET_PREFIX}••••••••${body.slice(-4)}`;
}
