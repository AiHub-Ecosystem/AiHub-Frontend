import {
  customerWebOrigin,
  endUserIpFromHeaders,
  originIsAllowed,
  PASSWORD_LOGIN_TIMEOUT_MS,
  postAihubWebSession,
  readCreatedWebSession,
  safeLocalPath,
  WEB_SESSION_TTL_SECONDS,
  webSessionCookie,
  expiredLegacyWebSessionCookie,
} from "@/lib/auth-session";
import { readAihubAuthError } from "@/lib/auth-bff";
import { DEMO_SESSION_TOKEN, isDemoCredentials } from "@/lib/demo-auth";
import { proofScopeCookie } from "@/lib/public-proof-key.mjs";

const noStore = { "Cache-Control": "no-store" };

function redirectToLogin(
  error: string,
  retry?: number,
  next?: string,
  returnTo = "/app/login"
) {
  const login = new URL(returnTo, customerWebOrigin());
  login.searchParams.set("error", error);
  if (retry !== undefined) login.searchParams.set("retry", String(retry));
  if (next) login.searchParams.set("next", next);
  return new Response(null, {
    status: 303,
    headers: { ...noStore, Location: login.toString() },
  });
}

function retryAfterSeconds(header: string | null) {
  const seconds =
    header && /^\d+$/.test(header)
      ? Number(header)
      : header
        ? Math.ceil((Date.parse(header) - Date.now()) / 1000)
        : 60;
  return Math.min(3600, Math.max(1, Number.isFinite(seconds) ? seconds : 60));
}

export async function POST(request: Request) {
  if (!originIsAllowed(request))
    return new Response(null, { status: 403, headers: noStore });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return new Response(null, { status: 400, headers: noStore });
  }
  const email = form.get("email");
  const password = form.get("password");
  const next = safeLocalPath(
    typeof form.get("next") === "string" ? (form.get("next") as string) : null
  );
  const returnTo = safeLocalPath(
    typeof form.get("return_to") === "string"
      ? (form.get("return_to") as string)
      : null,
    "/login"
  );
  if (
    typeof email !== "string" ||
    email.length < 1 ||
    email.length > 320 ||
    typeof password !== "string" ||
    password.length < 1 ||
    password.length > 256
  ) {
    return new Response(null, { status: 400, headers: noStore });
  }

  if (isDemoCredentials(email, password)) {
    const headers = new Headers({
      ...noStore,
      Location: new URL(next, customerWebOrigin()).toString(),
    });
    headers.append(
      "Set-Cookie",
      webSessionCookie(DEMO_SESSION_TOKEN, WEB_SESSION_TTL_SECONDS)
    );
    headers.append("Set-Cookie", expiredLegacyWebSessionCookie());
    headers.append("Set-Cookie", proofScopeCookie(email.trim().toLowerCase()));
    return new Response(null, {
      status: 303,
      headers,
    });
  }

  let upstream: Response;
  try {
    upstream = await postAihubWebSession(
      "/v1/auth/web-sessions",
      {
        email,
        password,
      },
      endUserIpFromHeaders(request.headers),
      request.headers,
      PASSWORD_LOGIN_TIMEOUT_MS
    );
  } catch {
    return redirectToLogin("unavailable", undefined, next, returnTo);
  }

  if (upstream.status === 401)
    return redirectToLogin("invalid", undefined, next, returnTo);
  if (upstream.status === 429) {
    return redirectToLogin(
      "rate-limited",
      retryAfterSeconds(upstream.headers.get("retry-after")),
      next,
      returnTo
    );
  }
  if (upstream.status === 503) {
    const { code } = await readAihubAuthError(upstream);
    if (code === "AUTH_MFA_UNAVAILABLE")
      return redirectToLogin("mfa-unavailable", undefined, next, returnTo);
  }
  if (!upstream.ok)
    return redirectToLogin("unavailable", undefined, next, returnTo);

  try {
    const sessionToken = await readCreatedWebSession(upstream);
    const headers = new Headers({
      ...noStore,
      Location: new URL(next, customerWebOrigin()).toString(),
    });
    headers.append(
      "Set-Cookie",
      webSessionCookie(sessionToken, WEB_SESSION_TTL_SECONDS)
    );
    headers.append("Set-Cookie", expiredLegacyWebSessionCookie());
    headers.append("Set-Cookie", proofScopeCookie(email.trim().toLowerCase()));
    return new Response(null, {
      status: 303,
      headers,
    });
  } catch {
    return redirectToLogin("unavailable", undefined, next, returnTo);
  }
}
