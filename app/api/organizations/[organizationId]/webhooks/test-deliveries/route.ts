import { randomUUID } from "node:crypto";
import {
  authorizeOrganizationPreview,
  previewJson,
  previewNoStore,
  readSmallJson,
} from "@/lib/organization-preview-bff";
import { WEBHOOK_HEADERS } from "@/lib/grader-contract";
import { validateCallbackUrl } from "@/lib/webhook-callback";
import {
  PREVIEW_TEST_SIGNING_SECRET,
  signWebhookPayload,
} from "@/lib/webhook-signature";

type RouteContext = { params: Promise<{ organizationId: string }> };

/**
 * Preview: builds the signed request the grader would send, without sending
 * it. Delivering from the BFF to a customer URL would make it an open
 * request relay; real deliveries belong to the grader (ADR-0027).
 */
export async function POST(request: Request, context: RouteContext) {
  const { organizationId } = await context.params;
  const access = await authorizeOrganizationPreview(
    request,
    organizationId,
    "active-manager",
    { mutation: true }
  );
  if (access.response) return access.response;
  const body = await readSmallJson(request);
  const callback = validateCallbackUrl(body?.callback_url);
  if (callback.problem)
    return Response.json(
      { error: { code: "INVALID_CALLBACK_URL", reason: callback.problem } },
      { status: 400, headers: previewNoStore }
    );
  const deliveryId = randomUUID();
  const jobId = `job_test_${deliveryId.slice(0, 8)}`;
  const rawBody = JSON.stringify({
    event: "job.succeeded",
    job_id: jobId,
    status: "succeeded",
    test: true,
    result: { overall_band: 6.5, confidence: 0.82, needs_review: false },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  return previewJson(
    {
      delivery: {
        delivery_id: deliveryId,
        event: "job.succeeded",
        job_id: jobId,
        delivered_at: new Date(timestamp * 1000).toISOString(),
        status_code: null,
        attempt: 1,
        latency_ms: null,
      },
      request: {
        method: "POST",
        url: callback.url,
        headers: {
          "Content-Type": "application/json",
          [WEBHOOK_HEADERS.event]: "job.succeeded",
          [WEBHOOK_HEADERS.delivery]: deliveryId,
          [WEBHOOK_HEADERS.signature]: signWebhookPayload(
            PREVIEW_TEST_SIGNING_SECRET,
            timestamp,
            rawBody
          ),
        },
        body: rawBody,
      },
      signed_with: PREVIEW_TEST_SIGNING_SECRET,
    },
    201
  );
}
