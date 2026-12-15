import { aihubFetch } from "@/lib/aihub-fetch";
import {
  DemoBoundaryError,
  DemoCredentialError,
  isDemoEnvironment,
  readDemoApiKey,
  readDemoEnvironment,
  readDemoUserIdentity,
  resolveDemoBaseUrl,
} from "@/lib/demo-gateway";

export type PracticeBoundaryCode =
  | "INVALID_REQUEST"
  | "UNAUTHORIZED"
  | "INVALID_USER_IDENTITY"
  | "AI_SERVICE_UNAVAILABLE"
  | "AI_SERVICE_CONTRACT_VIOLATION";

export class PracticeBoundaryError extends Error {
  constructor(readonly code: PracticeBoundaryCode) {
    super(code);
  }
}

export class PracticeUpstreamError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly retryable: boolean,
    readonly retryAfterMs?: number
  ) {
    super(code);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function credentials(request: Request) {
  let apiKey: string;
  let userIdentity: string;
  try {
    apiKey = readDemoApiKey(request);
    userIdentity = readDemoUserIdentity(request);
  } catch (error) {
    if (error instanceof DemoCredentialError) {
      throw new PracticeBoundaryError(
        error.code === "UNAUTHORIZED" ? "UNAUTHORIZED" : "INVALID_USER_IDENTITY"
      );
    }
    throw error;
  }
  const environment = readDemoEnvironment(request);
  if (!isDemoEnvironment(environment)) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  let baseUrl: string;
  try {
    baseUrl = resolveDemoBaseUrl(environment);
  } catch (error) {
    if (error instanceof DemoBoundaryError) {
      throw new PracticeBoundaryError("AI_SERVICE_UNAVAILABLE");
    }
    throw error;
  }
  return { apiKey, userIdentity, baseUrl };
}

async function upstream(
  request: Request,
  baseUrl: string,
  apiKey: string,
  userIdentity: string,
  path: string,
  idempotencyKey: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await aihubFetch(request.headers, `${baseUrl}${path}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
        "X-User-Identity": userIdentity,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(body),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
    });
  } catch {
    throw new PracticeBoundaryError("AI_SERVICE_UNAVAILABLE");
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error =
      isRecord(payload) && isRecord(payload["error"]) ? payload["error"] : null;
    throw new PracticeUpstreamError(
      typeof error?.["code"] === "string" ? error["code"] : "AI_SERVICE_ERROR",
      response.status,
      error?.["retryable"] === true,
      typeof error?.["retry_after_ms"] === "number"
        ? error["retry_after_ms"]
        : undefined
    );
  }
  if (!isRecord(payload) || !isRecord(payload["data"])) {
    throw new PracticeBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
  }
  return payload["data"];
}

export interface CreatePracticeExerciseBody {
  readonly sessionId: string;
  readonly exerciseIndex: number;
  readonly topic: string;
  readonly writingTask: 1 | 2;
  readonly criterion: string;
  readonly errorCode: string;
  readonly idempotencyKey: string;
}

export function parseCreateExerciseBody(
  input: unknown
): CreatePracticeExerciseBody {
  if (!isRecord(input)) throw new PracticeBoundaryError("INVALID_REQUEST");
  const sessionId = input["sessionId"];
  const exerciseIndex = input["exerciseIndex"];
  const topic = input["topic"];
  const criterion = input["criterion"];
  const errorCode = input["errorCode"];
  const idempotencyKey = input["idempotencyKey"];
  if (
    typeof sessionId !== "string" ||
    !UUID.test(sessionId) ||
    typeof exerciseIndex !== "number" ||
    !Number.isInteger(exerciseIndex) ||
    exerciseIndex < 1 ||
    typeof topic !== "string" ||
    topic.length === 0 ||
    topic.length > 200 ||
    (input["writingTask"] !== 1 && input["writingTask"] !== 2) ||
    typeof criterion !== "string" ||
    criterion.length === 0 ||
    typeof errorCode !== "string" ||
    errorCode.length === 0 ||
    typeof idempotencyKey !== "string" ||
    idempotencyKey.length === 0 ||
    idempotencyKey.length > 255
  ) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  return {
    sessionId,
    exerciseIndex,
    topic,
    writingTask: input["writingTask"] as 1 | 2,
    criterion,
    errorCode,
    idempotencyKey,
  };
}

/**
 * The browser never receives answer material (ADR-0254 decisions 1 and
 * 32): each row keeps only its number, text, and image. Explanations are
 * dropped too, because they commonly restate the answer.
 */
export function stripExerciseData(data: Record<string, unknown>) {
  const exercise = data["exercise"];
  if (!isRecord(data["meta"]) || !Array.isArray(exercise)) {
    throw new PracticeBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
  }
  return {
    meta: data["meta"],
    exercise: exercise.map((row) => {
      if (!isRecord(row)) {
        throw new PracticeBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
      }
      return {
        questions_no: row["questions_no"],
        question_text: row["question_text"],
        question_image: row["question_image"] ?? null,
      };
    }),
    planned_types: data["planned_types"],
  };
}

export async function createOrReopenPracticeExercise(
  request: Request,
  rawBody: unknown
) {
  const body = parseCreateExerciseBody(rawBody);
  const { apiKey, userIdentity, baseUrl } = credentials(request);
  const data = await upstream(
    request,
    baseUrl,
    apiKey,
    userIdentity,
    `/v2/ielts/writing/practice-sessions/${body.sessionId.toLowerCase()}/micro-exercises`,
    body.idempotencyKey,
    {
      exercise_index: body.exerciseIndex,
      topic: body.topic,
      writing_task: body.writingTask,
      criterion: body.criterion,
      error_code: body.errorCode,
    }
  );
  return stripExerciseData(data);
}

export interface SubmitPracticeAttemptBody {
  readonly exerciseId: string;
  readonly attemptKey: string;
  readonly answers: Readonly<Record<string, string>>;
  readonly durationMs?: number;
}

export function parseSubmitAttemptBody(
  input: unknown
): SubmitPracticeAttemptBody {
  if (!isRecord(input)) throw new PracticeBoundaryError("INVALID_REQUEST");
  const exerciseId = input["exerciseId"];
  const attemptKey = input["attemptKey"];
  const answers = input["answers"];
  const durationMs = input["durationMs"];
  if (
    typeof exerciseId !== "string" ||
    !UUID.test(exerciseId) ||
    typeof attemptKey !== "string" ||
    attemptKey.length === 0 ||
    attemptKey.length > 255 ||
    !isRecord(answers) ||
    Object.keys(answers).length > 200 ||
    Object.entries(answers).some(
      ([questionNo, answer]) =>
        !/^[1-9]\d*$/.test(questionNo) ||
        typeof answer !== "string" ||
        answer.length > 2000
    ) ||
    (durationMs !== undefined &&
      (typeof durationMs !== "number" ||
        !Number.isInteger(durationMs) ||
        durationMs < 0))
  ) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  return {
    exerciseId,
    attemptKey,
    answers: answers as SubmitPracticeAttemptBody["answers"],
    ...(durationMs === undefined ? {} : { durationMs }),
  };
}

export async function submitPracticeAttempt(
  request: Request,
  rawBody: unknown
) {
  const body = parseSubmitAttemptBody(rawBody);
  const { apiKey, userIdentity, baseUrl } = credentials(request);
  return upstream(
    request,
    baseUrl,
    apiKey,
    userIdentity,
    `/v2/ielts/writing/practice-exercises/${body.exerciseId.toLowerCase()}/attempts`,
    body.attemptKey,
    {
      answers: body.answers,
      ...(body.durationMs === undefined
        ? {}
        : { duration_ms: body.durationMs }),
    }
  );
}
