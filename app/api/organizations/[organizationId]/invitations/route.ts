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
  readCreateApiKeyBody,
  validOrganizationId,
} from "@/lib/organization-api-keys-bff";
import {
  parseCreatedInvitation,
  parseInvitationInput,
  parseInvitationList,
} from "@/lib/organization-members";
import {
  pickQuery,
  readOrganizationResource,
  type OrganizationRouteContext,
} from "@/lib/organization-resource-bff";
import { UUID_V4_PATTERN } from "@/lib/organizations";
import { refuseSandboxChange } from "@/lib/sandbox-organization";

export async function GET(request: Request, context: OrganizationRouteContext) {
  return readOrganizationResource(
    request,
    context,
    "invitations",
    pickQuery(request, ["limit", "cursor"]),
    parseInvitationList,
    "INVITATION_LIST_UNAVAILABLE"
  );
}

/**
 * Sends one invitation. The browser mints the Idempotency-Key once per
 * attempt, so a retry after a lost response cannot send a second email.
 */
export async function POST(
  request: Request,
  context: OrganizationRouteContext
) {
  if (!originIsAllowed(request))
    return new Response(null, { status: 403, headers: apiKeyNoStore });
  const denied = await requireWebSession(request);
  if (denied) return denied;
  const { organizationId } = await context.params;
  const sandboxRefusal = refuseSandboxChange(organizationId);
  if (sandboxRefusal) return sandboxRefusal;
  if (!validOrganizationId(organizationId))
    return new Response(null, { status: 404, headers: apiKeyNoStore });
  const idempotencyKey = request.headers.get("idempotency-key") ?? "";
  const input = parseInvitationInput(await readCreateApiKeyBody(request));
  if (!input || !UUID_V4_PATTERN.test(idempotencyKey))
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 400, headers: apiKeyNoStore }
    );
  try {
    const upstream = await authenticatedAihubFetch(
      request,
      webSessionIdFromRequest(request)!,
      `/v1/organizations/${encodeURIComponent(organizationId)}/invitations`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(input),
      }
    );
    return await forwardApiKeyResponse(upstream, (payload) => {
      const invitation = parseCreatedInvitation(payload);
      return invitation ? { data: invitation } : null;
    });
  } catch {
    return apiKeyRequestUnavailable("INVITATION_SEND_UNCERTAIN");
  }
}
