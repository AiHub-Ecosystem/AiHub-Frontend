import {
  authenticatedAihubFetch,
  originIsAllowed,
  rejectedWebSessionCookie,
  requireWebSession,
  webSessionClearHeaders,
  webSessionIdFromRequest,
} from "@/lib/auth-session";
import { DEMO_ORGANIZATION_ROSTER, isDemoSessionToken } from "@/lib/demo-auth";
import { dpopHandshakeResponse } from "@/lib/dpop-handshake";
import {
  parseOrganizationRoster,
  type OrganizationMembership,
} from "@/lib/organizations";
import {
  isSandboxOrganization,
  SANDBOX_ORGANIZATION,
} from "@/lib/sandbox-organization";
import { PREVIEW_SOURCE } from "@/data/console-preview";

export const previewNoStore = {
  "Cache-Control": "no-store",
  "X-AIHUB-Data-Source": PREVIEW_SOURCE,
};

const ORGANIZATION_ID = /^[A-Za-z0-9_-]{1,128}$/u;

export type PreviewAccess =
  | "member"
  /** Owners and admins, whatever the Organization's status (billing). */
  | "manager"
  /** Owners and admins of an active Organization (webhooks). */
  | "active-manager";

function allowed(organization: OrganizationMembership, access: PreviewAccess) {
  if (access === "member") return true;
  const manages = ["owner", "admin"].includes(organization.membershipRole);
  return access === "manager"
    ? manages
    : manages && organization.status === "active";
}

function error(code: string, status: number, clearCookie = false) {
  return Response.json(
    { error: { code } },
    {
      status,
      headers: webSessionClearHeaders(previewNoStore, clearCookie),
    }
  );
}

/**
 * Authorizes a Console preview route against the real roster in the pinned
 * contract (`GET /v1/organizations/me/members`), so preview data is only
 * shown inside an Organization the caller belongs to, with the right role.
 * Returns the membership, or the response to send instead.
 */
export async function authorizeOrganizationPreview(
  request: Request,
  organizationId: string,
  access: PreviewAccess,
  { mutation = false }: { mutation?: boolean } = {}
): Promise<
  | { organization: OrganizationMembership; response?: never }
  | { response: Response; organization?: never }
> {
  if (mutation && !originIsAllowed(request))
    return {
      response: new Response(null, { status: 403, headers: previewNoStore }),
    };
  const denied = await requireWebSession(request);
  if (denied) return { response: denied };
  if (!ORGANIZATION_ID.test(organizationId))
    return {
      response: new Response(null, { status: 404, headers: previewNoStore }),
    };
  if (isSandboxOrganization(organizationId))
    return mutation
      ? { response: error("SANDBOX_READ_ONLY", 403) }
      : { organization: SANDBOX_ORGANIZATION };

  const sessionId = webSessionIdFromRequest(request)!;
  if (isDemoSessionToken(sessionId)) {
    const organization = DEMO_ORGANIZATION_ROSTER.find(
      (entry) => entry.id === organizationId
    );
    if (!organization)
      return {
        response: new Response(null, { status: 404, headers: previewNoStore }),
      };
    if (!allowed(organization, access))
      return { response: error("FORBIDDEN", 403) };
    return { organization };
  }

  let upstream: Response;
  try {
    upstream = await authenticatedAihubFetch(
      request,
      webSessionIdFromRequest(request)!,
      "/v1/organizations/me/members"
    );
  } catch {
    return { response: error("ORGANIZATION_ROSTER_UNAVAILABLE", 503) };
  }
  const dpopHandshake = await dpopHandshakeResponse(upstream);
  if (dpopHandshake) return { response: dpopHandshake };
  if (!upstream.ok) {
    const clearCookie = !!rejectedWebSessionCookie(upstream);
    return {
      response: clearCookie
        ? error("AUTH_REQUIRED", 401, true)
        : error("ORGANIZATION_ROSTER_UNAVAILABLE", 503),
    };
  }
  let roster: OrganizationMembership[] | null;
  try {
    roster = parseOrganizationRoster(await upstream.json());
  } catch {
    roster = null;
  }
  if (!roster)
    return { response: error("ORGANIZATION_ROSTER_UNAVAILABLE", 502) };
  const organization = roster.find((item) => item.id === organizationId);
  // Not a member reads the same as an Organization that does not exist.
  if (!organization) return { response: error("NOT_FOUND", 404) };
  if (!allowed(organization, access))
    return { response: error("FORBIDDEN", 403) };
  return { organization };
}

/** A preview payload: always labelled, never cached. */
export function previewJson(data: unknown, status = 200) {
  return Response.json(
    { source: PREVIEW_SOURCE, data },
    { status, headers: previewNoStore }
  );
}

/**
 * For a page whose endpoint does not exist yet: says there is no data, which is
 * different from a failed load and from a real zero.
 */
export function unavailableJson() {
  return Response.json(
    { source: "unavailable", data: null },
    {
      headers: {
        "Cache-Control": "no-store",
        "X-AIHUB-Data-Source": "unavailable",
      },
    }
  );
}

/** Reads a small JSON body; anything else is `null`. */
export async function readSmallJson(request: Request, maxBytes = 8 * 1024) {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) return null;
  try {
    const text = await request.text();
    if (text.length > maxBytes) return null;
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
