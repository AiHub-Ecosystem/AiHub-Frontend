import {
  DEMO_ORGANIZATION_ROSTER_PAYLOAD,
  isDemoSessionToken,
} from "@/lib/demo-auth";
import { dpopHandshakeResponse } from "@/lib/dpop-handshake";
import { withSandboxOrganization } from "@/lib/sandbox-organization";
import {
  authenticatedAihubFetch,
  rejectedWebSessionCookie,
  webSessionClearHeaders,
  requireWebSession,
  webSessionIdFromRequest,
} from "@/lib/auth-session";

export async function GET(request: Request) {
  const denied = await requireWebSession(request);
  if (denied) return denied;
  const sessionId = webSessionIdFromRequest(request)!;
  if (isDemoSessionToken(sessionId)) {
    return Response.json(
      withSandboxOrganization(DEMO_ORGANIZATION_ROSTER_PAYLOAD),
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
  try {
    const upstream = await authenticatedAihubFetch(
      request,
      sessionId,
      "/v1/organizations/me/members"
    );
    const dpopHandshake = await dpopHandshakeResponse(upstream);
    if (dpopHandshake) return dpopHandshake;
    if (!upstream.ok) {
      const clearCookie = rejectedWebSessionCookie(upstream);
      return Response.json(
        {
          success: false,
          error: {
            code: clearCookie
              ? "AUTH_REQUIRED"
              : "ORGANIZATION_ROSTER_UNAVAILABLE",
          },
        },
        {
          status: clearCookie ? 401 : 503,
          headers: webSessionClearHeaders(
            { "Cache-Control": "no-store" },
            !!clearCookie
          ),
        }
      );
    }
    return Response.json(withSandboxOrganization(await upstream.json()), {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { success: false, error: { code: "ORGANIZATION_ROSTER_UNAVAILABLE" } },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
