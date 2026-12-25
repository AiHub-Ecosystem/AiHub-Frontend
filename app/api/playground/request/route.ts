import { NextResponse } from "next/server";
import { aihubFetch } from "@/lib/aihub-fetch";
import { requireWebSession } from "@/lib/auth-session";
import {
  readBoundedRequestBody,
  RequestBodyTooLargeError,
} from "@/lib/bounded-request-body";
import { isSameOrigin } from "@/lib/demo-gateway";
import { sandboxAnswer } from "@/data/sandbox-samples";
import { MAX_SPEAKING_BYTES } from "@/data/speaking-contract";
import { audioProblem } from "@/lib/playground-audio";
import { isSandboxOrganization } from "@/lib/sandbox-organization";
import {
  buildRelayRequest,
  isPlausibleApiKey,
  MAX_RELAY_BODY_CHARS,
  readCappedText,
  type RelayRefusal,
  type RelayRequest,
  type RelayResult,
} from "@/lib/playground-relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * AIHUB gives a /v2 Writing grade up to 125 seconds, then answers with its own
 * error. Waiting a little longer lets the Console show that answer.
 */
const UPSTREAM_TIMEOUT_MS = 130_000;
const SAMPLE_FILE_TIMEOUT_MS = 8_000;
/** The Published sample answer is about 100 KB; anything far larger is wrong. */
const MAX_SAMPLE_FILE_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_RELAY_BODY_CHARS * 4 + 8_192;

const NO_STORE = { "Cache-Control": "no-store" };

function fail(code: string, status: number) {
  return NextResponse.json({ error: { code } }, { status, headers: NO_STORE });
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

/** An id in the contract's shape: `req_` and 26 Crockford base32 characters. */
function sampleRequestId() {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const bytes = crypto.getRandomValues(new Uint8Array(26));
  return `req_${Array.from(bytes, (byte) => alphabet[byte % 32]).join("")}`;
}

/** The text values of a request, trimmed as buildRelayRequest reads them. */
function sampleValues(values: unknown): Record<string, string> {
  if (typeof values !== "object" || values === null) return {};
  return Object.fromEntries(
    Object.entries(values).flatMap(([name, value]) =>
      typeof value === "string" ? [[name, value.trim()]] : []
    )
  );
}

/**
 * The JSON payload, and the recording when the caller sends their own: then the
 * request is multipart, with the same JSON in `request` beside `audio`.
 */
async function readPayload(
  request: Request
): Promise<{ payload: unknown; audio: File | null }> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    const bytes = await readBoundedRequestBody(request, MAX_REQUEST_BYTES);
    return {
      payload: JSON.parse(new TextDecoder().decode(bytes)),
      audio: null,
    };
  }
  const bytes = await readBoundedRequestBody(
    request,
    MAX_SPEAKING_BYTES + MAX_REQUEST_BYTES
  );
  const form = await new Response(bytes, {
    headers: { "content-type": contentType },
  }).formData();
  const json = form.get("request");
  const audio = form.get("audio");
  if (typeof json !== "string" || !(audio instanceof File))
    throw new Error("incomplete multipart request");
  return { payload: JSON.parse(json), audio };
}

/** The form to send, or null when EduAI's sample file cannot be read. */
async function buildForm(
  { fields, file }: NonNullable<RelayRequest["form"]>,
  audio: File | null
): Promise<FormData | null> {
  const withFields = (blob: Blob) => {
    const form = new FormData();
    form.set(file.field, blob, file.name);
    for (const [name, value] of fields) form.set(name, value);
    return form;
  };
  if (audio) return withFields(audio);
  if (!file.url) return null;
  try {
    // The URL is a constant in the catalog, never something the caller sent.
    const response = await fetch(file.url, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(SAMPLE_FILE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    if (blob.size === 0 || blob.size > MAX_SAMPLE_FILE_BYTES) return null;
    return withFields(blob);
  } catch {
    return null;
  }
}

/**
 * Runs one catalog endpoint for the signed-in Console user with the API key
 * they pasted (or the server-held EduAI Sandbox key when running on Sandbox
 * with no key pasted). Keys are never logged and never echoed back.
 * Inside the Sandbox Organization nothing is called: the answer is sample data.
 * Production needs an explicit confirmation header because a real grade is billed.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return fail("FORBIDDEN", 403);
  const denied = await requireWebSession(request);
  if (denied) return denied;

  let payload: unknown;
  let audio: File | null;
  try {
    ({ payload, audio } = await readPayload(request));
  } catch (error) {
    return error instanceof RequestBodyTooLargeError
      ? fail("PAYLOAD_TOO_LARGE", 413)
      : fail("INVALID_REQUEST", 400);
  }
  if (typeof payload !== "object" || payload === null)
    return fail("INVALID_REQUEST", 400);
  if (audio && audioProblem(audio)) return fail("INVALID_AUDIO", 400);
  const input = payload as Record<string, unknown>;

  const sandbox =
    typeof input.organizationId === "string" &&
    isSandboxOrganization(input.organizationId);
  const started = Date.now();
  const built = buildRelayRequest({
    endpointId: input.endpointId,
    environment: sandbox ? "sandbox" : input.environment,
    values: input.values,
    body: input.body,
    fileName: audio?.name,
  });
  if (!built.ok) return fail(built.reason, REFUSAL_STATUS[built.reason]);
  const { endpoint, environment, url, method, headers, body, form } =
    built.request;

  if (sandbox) {
    const answer = sandboxAnswer(
      endpoint,
      sampleValues(input.values),
      sampleRequestId(),
      new Date(),
      body ?? ""
    );
    if (!answer) return fail("ENDPOINT_NOT_CALLABLE", 422);
    const result: RelayResult = {
      ...answer,
      elapsedMs: Date.now() - started,
      contentType: "application/json",
      truncated: false,
    };
    return NextResponse.json(result, { headers: NO_STORE });
  }

  const headerKey = request.headers.get("x-playground-api-key")?.trim() ?? "";
  const resolvedKey =
    headerKey.length > 0
      ? headerKey
      : // EduAI's shared key grades only EduAI's own recording.
        environment === "sandbox" && !audio
        ? (readDefaultSandboxKey() ?? "")
        : "";
  if (endpoint.auth === "key" && !isPlausibleApiKey(resolvedKey))
    return fail("API_KEY_REQUIRED", 400);
  if (
    environment === "production" &&
    request.headers.get("x-playground-confirm") !== "production"
  )
    return fail("PRODUCTION_NOT_CONFIRMED", 400);

  const formData = form ? await buildForm(form, audio) : null;
  if (form && !formData) return fail("SAMPLE_FILE_UNAVAILABLE", 502);

  const upstreamStarted = Date.now();
  try {
    const upstream = await aihubFetch(request.headers, url, {
      method,
      headers: {
        ...headers,
        Accept: "application/json",
        ...(endpoint.auth === "key" ? { "X-API-Key": resolvedKey } : {}),
      },
      body: formData ?? body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const { text, truncated } = await readCappedText(upstream);
    const result: RelayResult = {
      status: upstream.status,
      statusText: upstream.statusText,
      elapsedMs: Date.now() - upstreamStarted,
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
