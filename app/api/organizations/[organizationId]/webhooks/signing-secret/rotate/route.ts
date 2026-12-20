import {
  authorizeOrganizationPreview,
  previewJson,
} from "@/lib/organization-preview-bff";
import {
  generateSigningSecret,
  maskSigningSecret,
} from "@/lib/webhook-signature";

type RouteContext = { params: Promise<{ organizationId: string }> };

/**
 * Issues a new signing secret, returned once. Preview: the old secret is not
 * actually retired because no backend holds it yet (ADR-0027).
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
  const secret = generateSigningSecret();
  return previewJson(
    {
      signing_secret: secret,
      signing_secret_masked: maskSigningSecret(secret),
    },
    201
  );
}
