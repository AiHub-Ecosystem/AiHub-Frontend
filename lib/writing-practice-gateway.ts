import { createHash, randomUUID } from "node:crypto";

import { aihubFetch } from "@/lib/aihub-fetch";
import {
  demoBffHeaders,
  DemoBoundaryError,
  DemoCredentialError,
  isDemoEnvironment,
  readDemoApiKey,
  readDemoEnvironment,
  readDemoUserIdentity,
  resolveDemoBaseUrl,
} from "@/lib/demo-gateway";
import {
  LONG_WRITING_ERROR_LIMITS,
  LONG_WRITING_EXERCISES,
} from "@/data/writing-long-exercise";
import type { ExerciseType } from "@/embed/writing-micro/src/types";
import {
  isProxiedImageUrl,
  practiceImagePath,
} from "@/lib/writing-practice-image";
import { canRetryAutomatically } from "@/lib/writing-practice-relay";
import {
  forgetPending,
  listPending,
  reservePending,
  settlePending,
  type PendingOperation,
  type PracticeSession,
} from "@/lib/writing-practice-store";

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

/** The create operation's own budget leaves time to relay its answer. */
const CREATE_DEADLINE_MS = 45_000;
const RETRY_BACKOFF_MS = 1_000;
const MICRO_EXERCISE_TYPES = [
  "multiple_choice_single",
  "multiple_choice_multiple",
  "choose_from_list",
  "gap_filling",
  "annotation",
  "reorder",
  "short_writing",
] as const satisfies readonly Exclude<ExerciseType, "long_writing">[];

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

function retryAfterFrom(response: Response) {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

async function upstream(
  request: Request,
  baseUrl: string,
  apiKey: string,
  userIdentity: string,
  path: string,
  init: {
    method: "GET" | "POST";
    idempotencyKey?: string;
    body?: Record<string, unknown>;
  }
): Promise<Record<string, unknown>> {
  // Resolved before the request: a missing BFF credential is a configuration
  // error, and retrying it as a lost connection would only hide it.
  const environment = readDemoEnvironment(request);
  if (!isDemoEnvironment(environment)) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  let bffHeaders: HeadersInit;
  try {
    bffHeaders = demoBffHeaders(request, environment);
  } catch (error) {
    if (error instanceof DemoBoundaryError) {
      throw new PracticeBoundaryError("AI_SERVICE_UNAVAILABLE");
    }
    throw error;
  }
  let response: Response;
  try {
    response = await aihubFetch(request.headers, `${baseUrl}${path}`, {
      method: init.method,
      headers: {
        Accept: "application/json",
        ...(init.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
        "X-API-Key": apiKey,
        "X-User-Identity": userIdentity,
        ...(init.idempotencyKey === undefined
          ? {}
          : { "Idempotency-Key": init.idempotencyKey }),
        ...bffHeaders,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
    });
  } catch {
    if (request.signal.aborted) {
      throw new PracticeBoundaryError("AI_SERVICE_UNAVAILABLE");
    }
    // AIHUB may have finished the work, so the caller retries with its key.
    throw new PracticeUpstreamError("AI_SERVICE_UNAVAILABLE", 503, true);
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
        : retryAfterFrom(response)
    );
  }
  if (!isRecord(payload) || !isRecord(payload["data"])) {
    throw new PracticeBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
  }
  return payload["data"];
}

/**
 * Dispatches once; a retryable failure waits for `Retry-After` (or a short
 * backoff) and resends with the same key until the budget runs out.
 */
async function dispatchWithRetry(
  budgetMs: number,
  send: () => Promise<Record<string, unknown>>
) {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    try {
      return await send();
    } catch (error) {
      if (
        !(error instanceof PracticeUpstreamError) ||
        !canRetryAutomatically(error)
      ) {
        throw error;
      }
      const wait = error.retryAfterMs ?? RETRY_BACKOFF_MS;
      if (Date.now() + wait >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

export interface CreatePracticeExerciseBody {
  readonly exerciseIndex: number;
  readonly topic: string;
  readonly writingTask: 1 | 2;
  readonly criterion: string;
  readonly errorCode: string;
}

export function parseCreateExerciseBody(
  input: unknown
): CreatePracticeExerciseBody {
  if (!isRecord(input)) throw new PracticeBoundaryError("INVALID_REQUEST");
  const exerciseIndex = input["exerciseIndex"];
  const topic = input["topic"];
  const criterion = input["criterion"];
  const errorCode = input["errorCode"];
  if (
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
    errorCode.length === 0
  ) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  return {
    exerciseIndex,
    topic,
    writingTask: input["writingTask"] as 1 | 2,
    criterion,
    errorCode,
  };
}

const DISPLAY_META = [
  "id",
  "type",
  "exercise_id",
  "topic",
  "instruction",
  "difficulty",
  "number_of_questions",
];

/**
 * The browser never receives answer material (ADR-0254 decisions 1 and
 * 32): each row keeps its number, text, image, and what its control renders
 * from. Explanations, keys, sample answers and rubrics are dropped because
 * they restate the answer; only listed fields pass, so a new upstream field
 * stays on the server until someone decides to show it.
 */
export function stripExerciseData(data: Record<string, unknown>) {
  const exercise = data["exercise"];
  const meta = data["meta"];
  if (!isRecord(meta) || !Array.isArray(exercise)) {
    throw new PracticeBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
  }
  return {
    meta: Object.fromEntries(
      DISPLAY_META.filter((name) => meta[name] !== undefined).map((name) => [
        name,
        meta[name],
      ])
    ),
    exercise: exercise.map((row) => {
      if (!isRecord(row)) {
        throw new PracticeBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
      }
      return {
        questions_no: row["questions_no"],
        question_text: row["question_text"],
        question_image: row["question_image"] ?? null,
        ...(row["options"] === undefined ? {} : { options: row["options"] }),
        ...(row["text_for_annotation"] === undefined
          ? {}
          : { text_for_annotation: row["text_for_annotation"] }),
        ...(row["hint"] === undefined ? {} : { hint: row["hint"] }),
      };
    }),
    planned_types: data["planned_types"],
  };
}

function exerciseIdOf(data: Record<string, unknown>) {
  const meta = data["meta"];
  const exerciseId = isRecord(meta) ? meta["exercise_id"] : undefined;
  return typeof exerciseId === "string" && UUID.test(exerciseId)
    ? exerciseId
    : null;
}

/**
 * Makes `data` the exercise this session acts on and returns what the browser
 * may see of it, with question images pointed at this site's own relay.
 */
function openExercise(session: PracticeSession, data: Record<string, unknown>) {
  const exerciseId = exerciseIdOf(data);
  if (exerciseId === null) {
    throw new PracticeBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
  }
  const stripped = stripExerciseData(data);
  const images = new Map<number, string>();
  const exercise = stripped.exercise.map((row) => {
    const questionNo = row.questions_no;
    if (
      typeof questionNo !== "number" ||
      !isProxiedImageUrl(row.question_image)
    )
      return row;
    images.set(questionNo, row.question_image);
    return {
      ...row,
      question_image: practiceImagePath(exerciseId, questionNo),
    };
  });
  const type = stripped.meta["type"];
  session.exerciseId = exerciseId;
  session.exerciseType = typeof type === "string" ? type : null;
  session.images = images;
  return { ...stripped, exercise };
}

/** Where a reserved operation is sent, for its first dispatch and a replay. */
function operationPath(session: PracticeSession, operation: PendingOperation) {
  const exercise = `/v2/ielts/writing/practice-exercises/${operation.exerciseId.toLowerCase()}`;
  switch (operation.kind) {
    case "create":
      return `/v2/ielts/writing/practice-sessions/${session.sessionId}/micro-exercises`;
    case "create_long":
      return "/v2/ielts/writing/long-writing-exercises";
    case "create_micro":
      return "/v2/ielts/writing/micro-exercises/retained";
    case "grade":
      return `${exercise}/grades`;
    case "attempt":
      return `${exercise}/attempts`;
  }
}

/** Sends a reserved create until it is stored, always with its own key. */
async function dispatchCreate(
  request: Request,
  session: PracticeSession,
  operation: PendingOperation
) {
  const { apiKey, userIdentity, baseUrl } = credentials(request);
  const data = await dispatchWithRetry(CREATE_DEADLINE_MS, async () => {
    if (operation.result !== null) return operation.result;
    const result = await upstream(
      request,
      baseUrl,
      apiKey,
      userIdentity,
      operationPath(session, operation),
      {
        method: "POST",
        idempotencyKey: operation.key,
        body: operation.body,
      }
    );
    settlePending(session, operation.slot, result);
    return result;
  });
  return openExercise(session, data);
}

function bodyDigest(body: Record<string, unknown>) {
  return createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex")
    .slice(0, 16);
}

export async function createOrReopenPracticeExercise(
  request: Request,
  session: PracticeSession,
  rawBody: unknown
) {
  const body = parseCreateExerciseBody(rawBody);
  const upstreamBody = {
    exercise_index: body.exerciseIndex,
    topic: body.topic,
    writing_task: body.writingTask,
    criterion: body.criterion,
    error_code: body.errorCode,
  };
  // The slot carries the request's content, so changing the topic or
  // criterion is a new operation rather than a replay of the old one.
  const operation = reservePending(session, {
    kind: "create",
    slot: `create:${body.exerciseIndex}:${bodyDigest(upstreamBody)}`,
    key: randomUUID(),
    exerciseId: "",
    body: upstreamBody,
  });
  return dispatchCreate(request, session, operation);
}

/** The errors are named by code; their text comes from the server's own set. */
export function parseCreateLongWritingBody(input: unknown) {
  const writingTask = isRecord(input) ? input["writingTask"] : undefined;
  const errorCodes = isRecord(input) ? input["errorCodes"] : undefined;
  if (
    (writingTask !== 1 && writingTask !== 2) ||
    !Array.isArray(errorCodes) ||
    errorCodes.length < LONG_WRITING_ERROR_LIMITS.min ||
    errorCodes.length > LONG_WRITING_ERROR_LIMITS.max ||
    new Set(errorCodes).size !== errorCodes.length
  ) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  const source = LONG_WRITING_EXERCISES[writingTask];
  // Published order, so choosing the same errors in another order is the
  // same request.
  const errors = source.errors.filter((error) =>
    errorCodes.includes(error.errorCode)
  );
  if (errors.length !== errorCodes.length) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  return {
    topic: source.topic,
    writing_task: writingTask,
    errors: errors.map((error) => ({
      criterion: error.criterion,
      error_code: error.errorCode,
      prompt: source.prompt,
      question_type: source.questionType,
      ...(source.imageUrl === null ? {} : { image_url: source.imageUrl }),
      comments: [{ quote: error.quote, explanation: error.explanation }],
    })),
  };
}

export async function createLongWritingExercise(
  request: Request,
  session: PracticeSession,
  rawBody: unknown
) {
  const body = parseCreateLongWritingBody(rawBody);
  const slot = `create_long:${bodyDigest(body)}`;
  // An unfinished create keeps its key, so asking again cannot generate a
  // second exercise. Once stored, asking again is a request for a new one.
  if (listPending(session).some((item) => item.slot === slot && item.result)) {
    forgetPending(session, slot);
  }
  const operation = reservePending(session, {
    kind: "create_long",
    slot,
    key: randomUUID(),
    exerciseId: "",
    body,
  });
  return dispatchCreate(request, session, operation);
}

export function parseCreateStandaloneMicroExerciseBody(input: unknown) {
  const exerciseType = isRecord(input) ? input["exerciseType"] : undefined;
  const writingTask = isRecord(input) ? input["writingTask"] : undefined;
  const errorCode = isRecord(input) ? input["errorCode"] : undefined;
  if (
    typeof exerciseType !== "string" ||
    !MICRO_EXERCISE_TYPES.some((type) => type === exerciseType) ||
    (writingTask !== 1 && writingTask !== 2) ||
    typeof errorCode !== "string"
  ) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  const source = LONG_WRITING_EXERCISES[writingTask];
  const error = source.errors.find(
    (candidate) => candidate.errorCode === errorCode
  );
  if (!error) throw new PracticeBoundaryError("INVALID_REQUEST");
  return {
    topic: source.topic,
    writing_task: writingTask,
    criterion: error.criterion,
    error_code: error.errorCode,
    exercise_type: exerciseType as Exclude<ExerciseType, "long_writing">,
    prompt: source.prompt,
    question_type: source.questionType,
    ...(source.imageUrl === null ? {} : { image_url: source.imageUrl }),
    comments: [{ quote: error.quote, explanation: error.explanation }],
  };
}

export async function createStandaloneMicroExercise(
  request: Request,
  session: PracticeSession,
  rawBody: unknown
) {
  const body = parseCreateStandaloneMicroExerciseBody(rawBody);
  const slot = `create_micro:${bodyDigest(body)}`;
  if (listPending(session).some((item) => item.slot === slot && item.result)) {
    forgetPending(session, slot);
  }
  const operation = reservePending(session, {
    kind: "create_micro",
    slot,
    key: randomUUID(),
    exerciseId: "",
    body,
  });
  return dispatchCreate(request, session, operation);
}

async function readPracticeExercise(request: Request, exerciseId: string) {
  const { apiKey, userIdentity, baseUrl } = credentials(request);
  try {
    return await upstream(
      request,
      baseUrl,
      apiKey,
      userIdentity,
      `/v2/ielts/writing/practice-exercises/${exerciseId.toLowerCase()}`,
      { method: "GET" }
    );
  } catch (error) {
    if (!(error instanceof PracticeUpstreamError) || error.status !== 404)
      throw error;
    return upstream(
      request,
      baseUrl,
      apiKey,
      userIdentity,
      `/v2/ielts/writing/micro-exercises/${exerciseId.toLowerCase()}`,
      { method: "GET" }
    );
  }
}

/** Reopens one stored exercise with its attempt history (ADR-0254 d10, d21). */
export async function reopenPracticeExercise(
  request: Request,
  session: PracticeSession,
  exerciseId: string
) {
  if (!UUID.test(exerciseId)) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  const data = await readPracticeExercise(request, exerciseId);
  const history = await readPracticeAttemptHistory(request, exerciseId);
  // Only after both reads: a failed reopen must not point later grade and
  // submit calls at an exercise this session never loaded.
  return { exercise: openExercise(session, data), attempts: history.attempts };
}

/**
 * Every page of the attempt history, newest first (ADR-0254 decision 21).
 * The route is not on aihub-be main yet (it is in the unmerged #2415 branch),
 * so a missing route returns an empty history: reopening still sends init.
 */
export async function readPracticeAttemptHistory(
  request: Request,
  exerciseId: string
) {
  const { apiKey, userIdentity, baseUrl } = credentials(request);
  const attempts: unknown[] = [];
  let cursor: string | null = null;
  // shortcut: a bounded traversal; raise the cap if one learner history can
  // legitimately exceed it.
  for (let page = 0; page < 10; page++) {
    const query =
      cursor === null
        ? "?limit=200"
        : `?limit=200&cursor=${encodeURIComponent(cursor)}`;
    let data: Record<string, unknown>;
    try {
      data = await upstream(
        request,
        baseUrl,
        apiKey,
        userIdentity,
        `/v2/ielts/writing/practice-exercises/${exerciseId.toLowerCase()}/attempts${query}`,
        { method: "GET" }
      );
    } catch (error) {
      if (error instanceof PracticeUpstreamError && error.status === 404) {
        return { attempts, next_cursor: null };
      }
      throw error;
    }
    if (!Array.isArray(data["attempts"])) {
      throw new PracticeBoundaryError("AI_SERVICE_CONTRACT_VIOLATION");
    }
    attempts.push(...data["attempts"]);
    cursor =
      typeof data["next_cursor"] === "string" ? data["next_cursor"] : null;
    if (cursor === null) break;
  }
  return { attempts, next_cursor: cursor };
}

/**
 * Replays every pending operation with its original key, so a reload after a
 * lost response never dispatches a second time or spends extra quota.
 */
export async function replayPendingOperations(
  request: Request,
  session: PracticeSession
) {
  const { apiKey, userIdentity, baseUrl } = credentials(request);
  const outcomes: Array<{
    slot: string;
    kind: string;
    ok: boolean;
    code?: string;
  }> = [];
  for (const operation of listPending(session)) {
    if (operation.result !== null) continue;
    try {
      const data = await upstream(
        request,
        baseUrl,
        apiKey,
        userIdentity,
        operationPath(session, operation),
        {
          method: "POST",
          idempotencyKey: operation.key,
          body: operation.body,
        }
      );
      settlePending(session, operation.slot, data);
      if (
        operation.kind === "create" ||
        operation.kind === "create_long" ||
        operation.kind === "create_micro"
      ) {
        openExercise(session, data);
      }
      outcomes.push({ slot: operation.slot, kind: operation.kind, ok: true });
    } catch (error) {
      if (error instanceof PracticeUpstreamError) {
        outcomes.push({
          slot: operation.slot,
          kind: operation.kind,
          ok: false,
          code: error.code,
        });
        continue;
      }
      throw error;
    }
  }
  return outcomes;
}

export interface GradePracticeQuestionBody {
  readonly exerciseId: string;
  readonly questionNo: number;
  readonly userAnswer: string;
  readonly idempotencyKey: string;
}

/**
 * The session's exercise is the only one it may act on. A supplied id that
 * differs is a conflict, not something to silently replace: with two tabs on
 * one cookie, the other tab's answers would be stored against this exercise.
 */
function exerciseIdForSession(
  supplied: unknown,
  sessionExerciseId: string | null
) {
  if (sessionExerciseId === null) return supplied;
  if (supplied !== undefined && supplied !== sessionExerciseId) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  return sessionExerciseId;
}

const SHORT_ANSWER_LIMIT = 1500;
const LONG_ANSWER_LIMIT = 4000;

export function parseGradeQuestionBody(
  input: unknown,
  sessionExerciseId: string | null,
  exerciseType: string | null = null
): GradePracticeQuestionBody {
  if (!isRecord(input)) throw new PracticeBoundaryError("INVALID_REQUEST");
  const exerciseId = exerciseIdForSession(
    input["exerciseId"],
    sessionExerciseId
  );
  const questionNo = input["questionNo"];
  const userAnswer = input["userAnswer"];
  const idempotencyKey = input["idempotencyKey"];
  if (
    typeof exerciseId !== "string" ||
    !UUID.test(exerciseId) ||
    typeof questionNo !== "number" ||
    !Number.isInteger(questionNo) ||
    questionNo < 1 ||
    typeof userAnswer !== "string" ||
    userAnswer.length === 0 ||
    userAnswer.length >
      (exerciseType === "long_writing"
        ? LONG_ANSWER_LIMIT
        : SHORT_ANSWER_LIMIT) ||
    typeof idempotencyKey !== "string" ||
    idempotencyKey.length === 0 ||
    idempotencyKey.length > 255
  ) {
    throw new PracticeBoundaryError("INVALID_REQUEST");
  }
  return { exerciseId, questionNo, userAnswer, idempotencyKey };
}

export async function gradePracticeQuestion(
  request: Request,
  session: PracticeSession,
  rawBody: unknown
) {
  const body = parseGradeQuestionBody(
    rawBody,
    session.exerciseId,
    session.exerciseType
  );
  const { apiKey, userIdentity, baseUrl } = credentials(request);
  const operation = reservePending(session, {
    kind: "grade",
    slot: `grade:${body.exerciseId}:${body.questionNo}:${body.idempotencyKey}`,
    key: body.idempotencyKey,
    exerciseId: body.exerciseId,
    body: { question_no: body.questionNo, user_answer: body.userAnswer },
  });
  if (operation.result !== null) return operation.result;
  const data = await upstream(
    request,
    baseUrl,
    apiKey,
    userIdentity,
    operationPath(session, operation),
    { method: "POST", idempotencyKey: operation.key, body: operation.body }
  );
  settlePending(session, operation.slot, data);
  return data;
}

export interface SubmitPracticeAttemptBody {
  readonly exerciseId: string;
  readonly attemptKey: string;
  readonly answers: Readonly<Record<string, unknown>>;
  readonly durationMs?: number;
}

export function parseSubmitAttemptBody(
  input: unknown,
  sessionExerciseId: string | null = null
): SubmitPracticeAttemptBody {
  if (!isRecord(input)) throw new PracticeBoundaryError("INVALID_REQUEST");
  const exerciseId = exerciseIdForSession(
    input["exerciseId"],
    sessionExerciseId
  );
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
        (typeof answer !== "string" && !Array.isArray(answer))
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
    answers,
    ...(durationMs === undefined ? {} : { durationMs }),
  };
}

export async function submitPracticeAttempt(
  request: Request,
  session: PracticeSession,
  rawBody: unknown
) {
  const body = parseSubmitAttemptBody(rawBody, session.exerciseId);
  const { apiKey, userIdentity, baseUrl } = credentials(request);
  const operation = reservePending(session, {
    kind: "attempt",
    slot: `attempt:${body.exerciseId}:${body.attemptKey}`,
    key: body.attemptKey,
    exerciseId: body.exerciseId,
    body: {
      answers: body.answers,
      ...(body.durationMs === undefined
        ? {}
        : { duration_ms: body.durationMs }),
    },
  });
  if (operation.result !== null) return operation.result;
  const data = await upstream(
    request,
    baseUrl,
    apiKey,
    userIdentity,
    operationPath(session, operation),
    { method: "POST", idempotencyKey: operation.key, body: operation.body }
  );
  settlePending(session, operation.slot, data);
  return data;
}
