import { NextResponse } from "next/server";
import { aihubFetch } from "@/lib/aihub-fetch";
import { requireWebSession } from "@/lib/auth-session";
import {
  readBoundedRequestBody,
  RequestBodyTooLargeError,
} from "@/lib/bounded-request-body";
import { isSameOrigin } from "@/lib/demo-gateway";
import {
  buildRelayRequest,
  isPlausibleApiKey,
  MAX_RELAY_BODY_CHARS,
  readCappedText,
  type RelayRefusal,
  type RelayResult,
} from "@/lib/playground-relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Grading can take most of a minute; stop well before the proxy would. */
const UPSTREAM_TIMEOUT_MS = 90_000;
const MAX_REQUEST_BYTES = MAX_RELAY_BODY_CHARS * 4 + 8_192;

const NO_STORE = { "Cache-Control": "no-store" };

function fail(code: string, status: number) {
  return NextResponse.json(
    { error: { code } },
    { status, headers: NO_STORE }
  );
}

const REFUSAL_STATUS: Record<RelayRefusal, number> = {
  UNKNOWN_ENDPOINT: 404,
  ENDPOINT_NOT_CALLABLE: 422,
  INVALID_ENVIRONMENT: 400,
  INVALID_PARAMETER: 400,
  INVALID_BODY: 400,
};

function readDefaultSandboxKey(): string | null {
  const key = process.env.EDUAI_SANDBOX_API_KEY?.trim() ?? "";
  if (!key.startsWith("aihub_sandbox_") || !isPlausibleApiKey(key)) return null;
  return key;
}

/**
 * Runs one catalog endpoint for the signed-in Console user with the API key
 * they pasted (or the server-held EduAI Sandbox key when running on Sandbox
 * with no key pasted). Keys are never logged and never echoed back.
 * Production needs an explicit confirmation header because a real grade is billed.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return fail("FORBIDDEN", 403);
  const denied = await requireWebSession(request);
  if (denied) return denied;

  let payload: unknown;
  try {
    const bytes = await readBoundedRequestBody(request, MAX_REQUEST_BYTES);
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    return error instanceof RequestBodyTooLargeError
      ? fail("PAYLOAD_TOO_LARGE", 413)
      : fail("INVALID_REQUEST", 400);
  }
  if (typeof payload !== "object" || payload === null)
    return fail("INVALID_REQUEST", 400);
  const input = payload as Record<string, unknown>;

  const built = buildRelayRequest({
    endpointId: input.endpointId,
    environment: input.environment,
    values: input.values,
    body: input.body,
  });
  if (!built.ok) return fail(built.reason, REFUSAL_STATUS[built.reason]);
  const { endpoint, environment, url, method, headers, body } = built.request;

  const headerKey = request.headers.get("x-playground-api-key")?.trim() ?? "";
  const resolvedKey =
    headerKey.length > 0
      ? headerKey
      : environment === "sandbox"
        ? (readDefaultSandboxKey() ?? "")
        : "";
  if (endpoint.auth === "key" && !isPlausibleApiKey(resolvedKey))
    return fail("API_KEY_REQUIRED", 400);
  if (
    environment === "production" &&
    request.headers.get("x-playground-confirm") !== "production"
  )
    return fail("PRODUCTION_NOT_CONFIRMED", 400);

  const started = Date.now();
  try {
    const upstream = await aihubFetch(request.headers, url, {
      method,
      headers: {
        ...headers,
        Accept: "application/json",
        ...(endpoint.auth === "key" ? { "X-API-Key": resolvedKey } : {}),
      },
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const { text, truncated } = await readCappedText(upstream);
    const result: RelayResult = {
      status: upstream.status,
      statusText: upstream.statusText,
      elapsedMs: Date.now() - started,
      requestId: upstream.headers.get("x-request-id"),
      contentType: upstream.headers.get("content-type"),
      body: text,
      truncated,
    };
    return NextResponse.json(result, { headers: NO_STORE });
  } catch {
    return fail("UPSTREAM_UNAVAILABLE", 502);
  }
}
