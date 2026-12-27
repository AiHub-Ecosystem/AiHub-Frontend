import { aihubFetch } from "@/lib/aihub-fetch";
import {
  isFetchableImageUrl,
  WRITING_TASK1_CHART_TYPES,
} from "@/data/writing-task1-request";
import {
  parseWritingGradingEnvelope,
  parseWritingV2Feedback,
} from "@/data/scoring-response";
import {
  DemoBoundaryError,
  DemoCredentialError,
  demoBffHeaders,
  isDemoEnvironment,
  isSameOrigin,
  readDemoApiKey,
  readDemoEnvironment,
  readDemoUserIdentity,
  resolveDemoBaseUrl,
} from "@/lib/demo-gateway";
import {
  readBoundedRequestBody,
  RequestBodyTooLargeError,
} from "@/lib/bounded-request-body";
import {
  WRITING_TRIAL_PATH,
  WRITING_VERSION_HEADER,
} from "@/lib/writing-trial";

/**
 * Gateway for the public Writing grading demo.
 *
 * The demo transport — environment host pinning, same-origin checks, and
 * per-request key/identity headers — is shared with Speaking in
 * `lib/demo-gateway.ts`. What stays here is the Writing contract: two task
 * schemas, their field limits, and the idempotency key every submission carries.
 */

/** The endpoint's own limits, verified against the backend schemas. */
const MAX_JSON_BYTES = 256 * 1024;
const MAX_QUESTION_CHARS = 2_000;
const MAX_ESSAY_CHARS = 20_000;
const MAX_TOPIC_CHARS = 200;

const CHART_TYPES = new Set<string>(WRITING_TASK1_CHART_TYPES);

const ALLOWED_FIELDS: Record<1 | 2, Set<string>> = {
  1: new Set(["task", "question", "essay", "chart_type", "image_url"]),
  2: new Set(["task", "question", "essay", "topic"]),
};

export type WritingTask = 1 | 2;

export type WritingErrorCode =
  | "INVALID_REQUEST"
  | "PAYLOAD_TOO_LARGE"
  | "UNAUTHORIZED"
  | "INVALID_USER_IDENTITY"
  | "AI_SERVICE_ERROR"
  | "AI_SERVICE_CONTRACT_VIOLATION"
  | "AI_SERVICE_THROTTLED"
  | "AI_SERVICE_UNAVAILABLE"
  | "AI_SERVICE_TIMEOUT";

export class ScoringBoundaryError extends Error {
  constructor(readonly code: WritingErrorCode) {
    super(code);
    this.name = "ScoringBoundaryError";
  }
}

export type WritingRequest = {
  task: WritingTask;
  question: string;
  essay: string;
  chartType?: string;
  imageUrl?: string;
  topic?: string;
};

function readIdempotencyKey(request: Request): string {
  const key = request.headers.get("idempotency-key")?.trim() ?? "";
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      key
    )
  ) {
    throw new ScoringBoundaryError("INVALID_REQUEST");
  }
  return key;
}

/**
 * An upstream failure keeps its code, its `retryable` flag and its
 * `retry_after_ms`. `RATE_LIMITED`, `QUOTA_EXCEEDED` and `FORBIDDEN` are
 * different problems and a visitor has to be able to tell them apart; only the
 * message is replaced, with text written here.
 */
export class ScoringUpstreamError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly retryable: boolean,
    // Kept in the upstream spelling: it reaches the client verbatim, and
    // renaming it here would make the demo's error payload a second dialect.
    readonly retry_after_ms?: number
  ) {
    super(code);
    this.name = "ScoringUpstreamError";
  }
}

function invalidRequest() {
  return new ScoringBoundaryError("INVALID_REQUEST");
}

/** Only the pinned host of the tier the demo selected, or nothing at all. */
function getDemoBaseUrl(environment: string, allowDevelopmentMock: boolean) {
  if (!isDemoEnvironment(environment))
    throw new ScoringBoundaryError("INVALID_REQUEST");
  try {
    return resolveDemoBaseUrl(environment, allowDevelopmentMock);
  } catch (error) {
    if (error instanceof DemoBoundaryError) {
      throw new ScoringBoundaryError("AI_SERVICE_UNAVAILABLE");
    }
    throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown, maxChars: number): string | null {
  if (typeof value !== "string") return null;
  if (!value.trim() || value.length > maxChars) return null;
  return value;
}

export async function parseWritingRequest(
  request: Request
): Promise<WritingRequest> {
  if (!isSameOrigin(request)) throw invalidRequest();

  let raw: string;
  try {
    const bytes = await readBoundedRequestBody(request, MAX_JSON_BYTES);
    raw = new TextDecoder().decode(bytes);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      throw new ScoringBoundaryError("PAYLOAD_TOO_LARGE");
    }
    throw invalidRequest();
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw invalidRequest();
  }
  if (!isRecord(body)) throw invalidRequest();

  const task = body.task;
  if (task !== 1 && task !== 2) throw invalidRequest();
  if (Object.keys(body).some((key) => !ALLOWED_FIELDS[task].has(key))) {
    throw invalidRequest();
  }

  const question = requiredText(body.question, MAX_QUESTION_CHARS);
  if (question === null) throw invalidRequest();

  const essay = requiredText(body.essay, MAX_ESSAY_CHARS);
  if (essay === null) throw invalidRequest();

  if (task === 2) {
    const topic = requiredText(body.topic, MAX_TOPIC_CHARS);
    if (topic === null) throw invalidRequest();
    return { task, question, essay, topic };
  }

  const chartType = body.chart_type;
  if (typeof chartType !== "string" || !CHART_TYPES.has(chartType)) {
    throw invalidRequest();
  }

  const imageUrl = body.image_url;
  if (typeof imageUrl !== "string" || !isFetchableImageUrl(imageUrl)) {
    throw invalidRequest();
  }

  return { task, question, essay, chartType, imageUrl };
}

/**
 * Upstream wire format is snake_case. The remap happens here, never in the
 * component.
 */
function toUpstreamBody(input: WritingRequest) {
  if (input.task === 2) {
    return {
      question: input.question,
      essay: input.essay,
      topic: input.topic as string,
    };
  }
  return {
    question: input.question,
    essay: input.essay,
    chart_type: input.chartType as string,
    image_url: input.imageUrl as string,
  };
}

function readUpstreamError(payload: unknown, status: number) {
  const code =
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "object" &&
    payload.error !== null &&
    "code" in payload.error &&
    typeof payload.error.code === "string"
      ? payload.error.code
      : null;

  if (!code) {
    throw new ScoringBoundaryError(
      status === 413
        ? "PAYLOAD_TOO_LARGE"
        : status === 429
          ? "AI_SERVICE_THROTTLED"
          : status === 504
            ? "AI_SERVICE_TIMEOUT"
            : status === 503
              ? "AI_SERVICE_UNAVAILABLE"
              : "AI_SERVICE_ERROR"
    );
  }

  const error = payload as {
    error: { retryable?: unknown; retry_after_ms?: unknown };
  };
  return new ScoringUpstreamError(
    code,
    status,
    error.error.retryable === true,
    typeof error.error.retry_after_ms === "number"
      ? error.error.retry_after_ms
      : undefined
  );
}

export async function gradeWriting(request: Request, requestId: string) {
  const input = await parseWritingRequest(request);
  let apiKey: string;
  let userIdentity: string;
  try {
    apiKey = readDemoApiKey(request);
    userIdentity = readDemoUserIdentity(request);
  } catch (error) {
    if (error instanceof DemoCredentialError) {
      throw new ScoringBoundaryError(error.code);
    }
    throw error;
  }
  const environment = readDemoEnvironment(request);
  if (!isDemoEnvironment(environment)) throw invalidRequest();
  const version = request.headers.get(WRITING_VERSION_HEADER);
  if (
    version !== null &&
    (version !== "2" || environment !== "sandbox" || input.task !== 2)
  ) {
    throw invalidRequest();
  }
  const trial = version === "2";
  const baseUrl = getDemoBaseUrl(environment, !trial);
  const path = trial
    ? WRITING_TRIAL_PATH
    : `/v1/ielts/writing/task${input.task}/grade`;

  // The browser retains this key for retries of the same logical submission.
  const idempotencyKey = readIdempotencyKey(request);

  const controller = new AbortController();
  // Leave time for the upstream error to reach the browser after its 60s/125s budget.
  const timeout = setTimeout(
    () => controller.abort("scoring-timeout"),
    trial ? 135_000 : 65_000
  );
  const abortRequest = () => controller.abort("request-aborted");
  request.signal.addEventListener("abort", abortRequest, { once: true });

  let response: Response;
  try {
    response = await aihubFetch(request.headers, `${baseUrl}${path}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
        "X-User-Identity": userIdentity,
        "X-Correlation-Id": requestId,
        "Idempotency-Key": idempotencyKey,
        ...demoBffHeaders(
          request,
          environment,
          trial ? "trusted-visitor" : undefined
        ),
      },
      body: JSON.stringify(toUpstreamBody(input)),
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
  } catch {
    if (controller.signal.reason === "scoring-timeout") {
      throw new ScoringBoundaryError("AI_SERVICE_TIMEOUT");
    }
    throw new ScoringBoundaryError("AI_SERVICE_UNAVAILABLE");
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", abortRequest);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    if (!response.ok) throw readUpstreamError(null, response.status);
    throw new ScoringBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
  }
  if (!response.ok) throw readUpstreamError(payload, response.status);

  if (trial) {
    const feedback = parseWritingV2Feedback(payload);
    if (!feedback)
      throw new ScoringBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
    return {
      data: feedback.data,
      meta: {
        request_id: requestId,
        correlation_id: requestId,
        service: "writing",
        operation: "writing.v2.task2.grade",
      },
    };
  }

  const parsed = parseWritingGradingEnvelope(payload);
  if (!parsed) throw new ScoringBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");

  return {
    data: parsed.data,
    meta: {
      request_id: requestId,
      correlation_id: requestId,
      service: "writing",
      operation: `writing.task${input.task}.grade`,
    },
  };
}
