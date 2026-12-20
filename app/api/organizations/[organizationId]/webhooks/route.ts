import { previewWebhooks } from "@/data/console-preview";
import {
  authorizeOrganizationPreview,
  previewJson,
  previewNoStore,
  readSmallJson,
} from "@/lib/organization-preview-bff";
import { validateCallbackUrl } from "@/lib/webhook-callback";
import {
  generateSigningSecret,
  maskSigningSecret,
} from "@/lib/webhook-signature";

type RouteContext = { params: Promise<{ organizationId: string }> };

/** Preview: webhook configuration is not in the pinned contract (ADR-0027). */
export async function GET(request: Request, context: RouteContext) {
  const { organizationId } = await context.params;
  const access = await authorizeOrganizationPreview(
    request,
    organizationId,
    "active-manager"
  );
  if (access.response) return access.response;
  return previewJson(previewWebhooks(new Date()));
}

/**
 * Saves the callback URL. The first save issues a signing secret, returned
 * once in `signing_secret`; later reads only carry the masked form. Preview:
 * nothing is stored, so a reload shows the preview endpoint again.
 */
export async function PUT(request: Request, context: RouteContext) {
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
  const issueSecret = body?.issue_signing_secret === true;
  const secret = issueSecret ? generateSigningSecret() : null;
  return previewJson({
    endpoint: {
      callback_url: callback.url,
      events: ["job.succeeded", "job.failed"],
      signing_secret_masked: secret ? maskSigningSecret(secret) : null,
    },
    ...(secret ? { signing_secret: secret } : {}),
  });
}
