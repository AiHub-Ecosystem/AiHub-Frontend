import {
  authenticatedAihubFetch,
  originIsAllowed,
  requireWebSession,
  webSessionIdFromRequest,
} from "@/lib/auth-session";
import { dpopHandshakeResponse } from "@/lib/dpop-handshake";
import { noStore, upstreamFailure } from "@/lib/account-avatar";
import {
  isLegalDocumentVersion,
  type LegalDocumentVersions,
} from "@/lib/legal-acceptance";

export async function POST(request: Request) {
  if (!originIsAllowed(request))
    return new Response(null, { status: 403, headers: noStore });
  const denied = await requireWebSession(request);
  if (denied) return denied;
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("invalid body");
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 400, headers: noStore }
    );
  }
  const terms = body.terms_of_service_version;
  const privacy = body.privacy_policy_version;
  if (
    (terms === undefined && privacy === undefined) ||
    (terms !== undefined && !isLegalDocumentVersion(terms)) ||
    (privacy !== undefined && !isLegalDocumentVersion(privacy))
  )
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 400, headers: noStore }
    );

  try {
    const upstream = await authenticatedAihubFetch(
      request,
      webSessionIdFromRequest(request)!,
      "/v1/me/legal-acceptances",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(terms === undefined ? {} : { terms_of_service_version: terms }),
          ...(privacy === undefined ? {} : { privacy_policy_version: privacy }),
        } satisfies Partial<LegalDocumentVersions>),
      }
    );
    const dpopHandshake = await dpopHandshakeResponse(upstream);
    if (dpopHandshake) return dpopHandshake;
    if (!upstream.ok)
      return upstreamFailure(upstream, "LEGAL_ACCEPTANCE_UNAVAILABLE");
    return Response.json(await upstream.json(), { headers: noStore });
  } catch {
    return Response.json(
      { error: { code: "LEGAL_ACCEPTANCE_UNAVAILABLE" } },
      { status: 503, headers: noStore }
    );
  }
}
