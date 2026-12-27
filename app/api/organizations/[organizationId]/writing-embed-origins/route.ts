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
  parseWritingEmbedOriginConfiguration,
  parseWritingEmbedOriginList,
  validWritingEmbedOrigin,
  type WritingEmbedEnvironment,
} from "@/lib/writing-embed-origins";
import { isSandboxOrganization } from "@/lib/sandbox-organization";

type RouteContext = { params: Promise<{ organizationId: string }> };
const path = (id: string) =>
  `/v1/organizations/${encodeURIComponent(id)}/writing-embed-origins`;

function allowedOrganization(organizationId: string) {
  return !isSandboxOrganization(organizationId);
}

async function forwardOriginResponse(
  upstream: Response,
  environment?: WritingEmbedEnvironment,
  list = false
) {
  if (upstream.status === 409) {
    return Response.json(
      { error: { code: "ORGANIZATION_CREATION_LIMIT_REACHED" } },
      { status: 409, headers: apiKeyNoStore }
    );
  }
  return forwardApiKeyResponse(upstream, (payload) => {
    const data = list
      ? parseWritingEmbedOriginList(payload)
      : environment
        ? parseWritingEmbedOriginConfiguration(payload, environment)
        : null;
    return data ? { data } : null;
  });
}

function environment(value: unknown): value is WritingEmbedEnvironment {
  return value === "production" || value === "sandbox";
}

export async function GET(request: Request, context: RouteContext) {
  const denied = await requireWebSession(request);
  if (denied) return denied;
  const { organizationId } = await context.params;
  if (
    !validOrganizationId(organizationId) ||
    !allowedOrganization(organizationId)
  )
    return new Response(null, { status: 404, headers: apiKeyNoStore });
  try {
    const upstream = await authenticatedAihubFetch(
      request,
      webSessionIdFromRequest(request)!,
      path(organizationId)
    );
    return await forwardOriginResponse(upstream, undefined, true);
  } catch {
    return apiKeyRequestUnavailable("WRITING_EMBED_ORIGIN_LIST_UNAVAILABLE");
  }
}

export async function POST(request: Request, context: RouteContext) {
  if (!originIsAllowed(request))
    return new Response(null, { status: 403, headers: apiKeyNoStore });
  const denied = await requireWebSession(request);
  if (denied) return denied;
  const { organizationId } = await context.params;
  if (
    !validOrganizationId(organizationId) ||
    !allowedOrganization(organizationId)
  )
    return new Response(null, { status: 404, headers: apiKeyNoStore });
  const body = (await readCreateApiKeyBody(request)) as {
    environment?: unknown;
    origin?: unknown;
  } | null;
  if (
    !body ||
    !environment(body.environment) ||
    typeof body.origin !== "string" ||
    body.origin.length < 1 ||
    body.origin.length > 2048 ||
    !validWritingEmbedOrigin(body.origin, body.environment)
  )
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 400, headers: apiKeyNoStore }
    );
  try {
    const upstream = await authenticatedAihubFetch(
      request,
      webSessionIdFromRequest(request)!,
      path(organizationId),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );
    return await forwardOriginResponse(upstream, body.environment);
  } catch {
    return apiKeyRequestUnavailable("WRITING_EMBED_ORIGIN_ADD_UNCERTAIN");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  if (!originIsAllowed(request))
    return new Response(null, { status: 403, headers: apiKeyNoStore });
  const denied = await requireWebSession(request);
  if (denied) return denied;
  const { organizationId } = await context.params;
  if (
    !validOrganizationId(organizationId) ||
    !allowedOrganization(organizationId)
  )
    return new Response(null, { status: 404, headers: apiKeyNoStore });
  const query = new URL(request.url).searchParams;
  const selectedEnvironment = query.get("environment");
  const origin = query.get("origin");
  if (!environment(selectedEnvironment) || !origin || origin.length > 2048)
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 400, headers: apiKeyNoStore }
    );
  try {
    const upstream = await authenticatedAihubFetch(
      request,
      webSessionIdFromRequest(request)!,
      `${path(organizationId)}?${new URLSearchParams({ environment: selectedEnvironment, origin })}`,
      { method: "DELETE" }
    );
    return await forwardOriginResponse(upstream, selectedEnvironment);
  } catch {
    return apiKeyRequestUnavailable("WRITING_EMBED_ORIGIN_REMOVE_UNCERTAIN");
  }
}
