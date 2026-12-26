import {
  AUTH_NO_STORE,
  postAihubAuth,
  readAihubAuthError,
} from "@/lib/auth-bff";
import {
  newSignupBinding,
  originIsAllowed,
  signupBindingCookie,
} from "@/lib/auth-session";
import { isLegalDocumentVersion } from "@/lib/legal-acceptance";

export async function POST(request: Request) {
  if (!originIsAllowed(request))
    return new Response(null, { status: 403, headers: AUTH_NO_STORE });

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 400, headers: AUTH_NO_STORE }
    );
  }

  const body = input as Record<string, unknown> | null;
  const { email, username, password, legal_acceptance } = body ?? {};
  const legalAcceptance =
    legal_acceptance && typeof legal_acceptance === "object"
      ? (legal_acceptance as Record<string, unknown>)
      : null;
  const fields = [
    typeof email !== "string" || email.length < 1 || email.length > 320
      ? "email"
      : null,
    typeof username !== "string" || username.length < 1 || username.length > 64
      ? "username"
      : null,
    typeof password !== "string" ||
    [...password].length < 12 ||
    [...password].length > 128
      ? "password"
      : null,
  ].filter((field): field is string => field !== null);
  if (fields.length > 0) {
    return Response.json(
      { error: { code: "INVALID_REQUEST", fields } },
      { status: 400, headers: AUTH_NO_STORE }
    );
  }
  if (
    !legalAcceptance ||
    !isLegalDocumentVersion(legalAcceptance.terms_of_service_version) ||
    !isLegalDocumentVersion(legalAcceptance.privacy_policy_version)
  ) {
    return Response.json(
      { error: { code: "LEGAL_ACCEPTANCE_REQUIRED" } },
      { status: 409, headers: AUTH_NO_STORE }
    );
  }
  const legalAcceptanceToForward = {
    terms_of_service_version: legalAcceptance.terms_of_service_version,
    privacy_policy_version: legalAcceptance.privacy_policy_version,
  };

  const browserBinding = newSignupBinding();
  const upstream = await postAihubAuth(
    "/v1/auth/register",
    {
      email,
      username,
      password,
      browser_binding: browserBinding,
      legal_acceptance: legalAcceptanceToForward,
    },
    request.headers
  );
  if (!upstream)
    return Response.json(
      { error: { code: "UNAVAILABLE" } },
      { status: 503, headers: AUTH_NO_STORE }
    );

  if (upstream.status === 201) {
    let responseBody: { data?: { status?: unknown } };
    try {
      responseBody = await upstream.json();
    } catch {
      responseBody = {};
    }
    if (responseBody.data?.status === "pending_verification") {
      const headers = new Headers(AUTH_NO_STORE);
      headers.append("Set-Cookie", signupBindingCookie(browserBinding));
      return Response.json(
        { status: "pending_verification" },
        { status: 201, headers }
      );
    }
  }

  const upstreamError = await readAihubAuthError(upstream);
  if (
    upstream.status === 409 &&
    (upstreamError.code === "AUTH_IDENTITY_UNAVAILABLE" ||
      upstreamError.code === "LEGAL_ACCEPTANCE_REQUIRED")
  )
    return Response.json(
      { error: { code: upstreamError.code } },
      { status: 409, headers: AUTH_NO_STORE }
    );

  if (upstream.status === 400 && upstreamError.code === "INVALID_REQUEST")
    return Response.json(
      { error: { code: upstreamError.code } },
      { status: 400, headers: AUTH_NO_STORE }
    );

  if (upstream.status === 429 && upstreamError.code === "RATE_LIMITED") {
    return Response.json(
      {
        error: {
          code: upstreamError.code,
          retry_after_seconds: upstreamError.retryAfterSeconds,
        },
      },
      { status: 429, headers: AUTH_NO_STORE }
    );
  }

  if (
    upstream.status === 503 &&
    upstreamError.code === "AUTH_EMAIL_DELIVERY_UNAVAILABLE"
  )
    return Response.json(
      { error: { code: upstreamError.code } },
      { status: 503, headers: AUTH_NO_STORE }
    );

  return Response.json(
    { error: { code: "UNAVAILABLE" } },
    { status: 503, headers: AUTH_NO_STORE }
  );
}
