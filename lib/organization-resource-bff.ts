import {
  authenticatedAihubFetch,
  requireWebSession,
  webSessionIdFromRequest,
} from "@/lib/auth-session";
import {
  apiKeyNoStore,
  apiKeyRequestUnavailable,
  forwardApiKeyResponse,
  validOrganizationId,
} from "@/lib/organization-api-keys-bff";
import { isSandboxOrganization } from "@/lib/sandbox-organization";

export type OrganizationRouteContext = {
  params: Promise<{ organizationId: string }>;
};

/**
 * Reads one Organization resource from EduAI for the signed-in caller and
 * answers with the parsed body, or with the upstream's error code. EduAI
 * decides who may read it; the BFF only relays that decision.
 */
export async function readOrganizationResource(
  request: Request,
  context: OrganizationRouteContext,
  resource: string,
  query: URLSearchParams,
  parse: (payload: unknown) => unknown,
  unavailableCode: string
) {
  const denied = await requireWebSession(request);
  if (denied) return denied;
  const { organizationId } = await context.params;
  if (!validOrganizationId(organizationId))
    return new Response(null, { status: 404, headers: apiKeyNoStore });
  // The Sandbox Organization has no members, invitations or history to read.
  if (isSandboxOrganization(organizationId))
    return Response.json(
      { data: { items: [], next_cursor: null } },
      { status: 200, headers: apiKeyNoStore }
    );
  const search = query.toString();
  try {
    const upstream = await authenticatedAihubFetch(
      request,
      webSessionIdFromRequest(request)!,
      `/v1/organizations/${encodeURIComponent(organizationId)}/${resource}${search ? `?${search}` : ""}`
    );
    return await forwardApiKeyResponse(upstream, (payload) => {
      const data = parse(payload);
      return data ? { data } : null;
    });
  } catch {
    return apiKeyRequestUnavailable(unavailableCode);
  }
}

/** Copies only the named query parameters that hold a short, plain value. */
export function pickQuery(request: Request, names: string[]): URLSearchParams {
  const source = new URL(request.url).searchParams;
  const picked = new URLSearchParams();
  for (const name of names) {
    const value = source.get(name);
    if (value && /^[A-Za-z0-9_.:+-]{1,200}$/u.test(value))
      picked.set(name, value);
  }
  return picked;
}
