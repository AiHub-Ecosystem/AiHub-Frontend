import {
  authenticatedAihubFetch,
  originIsAllowed,
  requireWebSession,
  webSessionIdFromRequest,
} from "@/lib/auth-session";
import {
  apiKeyNoStore,
  apiKeyRequestUnavailable,
  forwardApiKeyResponse,
  validApiKeyId,
  validOrganizationId,
} from "@/lib/organization-api-keys-bff";
import { refuseSandboxChange } from "@/lib/sandbox-organization";

type RouteContext = {
  params: Promise<{ organizationId: string; apiKeyId: string }>;
};

export async function DELETE(request: Request, context: RouteContext) {
  if (!originIsAllowed(request))
    return new Response(null, { status: 403, headers: apiKeyNoStore });
  const denied = await requireWebSession(request);
  if (denied) return denied;
  const { organizationId, apiKeyId } = await context.params;
  const sandboxRefusal = refuseSandboxChange(organizationId);
  if (sandboxRefusal) return sandboxRefusal;
  if (!validOrganizationId(organizationId) || !validApiKeyId(apiKeyId))
    return new Response(null, { status: 404, headers: apiKeyNoStore });

  try {
    const upstream = await authenticatedAihubFetch(
      request,
      webSessionIdFromRequest(request)!,
      `/v1/organizations/${encodeURIComponent(organizationId)}/api-keys/${encodeURIComponent(apiKeyId)}`,
      { method: "DELETE" }
    );
    return await forwardApiKeyResponse(upstream, () => undefined);
  } catch {
    return apiKeyRequestUnavailable("API_KEY_REVOKE_UNAVAILABLE");
  }
}
