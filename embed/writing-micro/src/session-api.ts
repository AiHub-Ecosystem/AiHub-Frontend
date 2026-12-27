/**
 * The only module that talks to AIHUB in session mode. `fetch` is passed in,
 * so the unit tests run without a network; every URL is relative and the
 * token appears in nothing but the Authorization header.
 */
import {
  IMAGE_MAX_BYTES,
  parseAttemptResult,
  parseErrorPayload,
  parseGradeResult,
  parseImageContentType,
  parseSessionExercise,
  type GradeResult,
  type SessionError,
  type SessionExercise,
} from "./embed-session.js";
import type { AttemptSummary } from "./types.js";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Bounds one call, so a stalled response cannot hold the frame open. */
export const REQUEST_TIMEOUT_MS = 15_000;
/**
 * `writing.practiceExercises.grades.create` allows 20_000 ms in the backend
 * operation catalog; add a 5 s margin so the server's own timeout arrives first.
 */
export const GRADE_REQUEST_TIMEOUT_MS = 25_000;

export interface SessionApiDeps {
  readonly fetchImpl: FetchLike;
  readonly token: string;
  /** Bounds how long a stalled request may hold the learner's attempt. */
  readonly timeoutMs?: number;
  /** Bounds a grading call independently from faster session calls. */
  readonly gradeTimeoutMs?: number;
  /** Upper bound for fetched image bytes; defaults to IMAGE_MAX_BYTES. */
  readonly imageMaxBytes?: number;
}

export interface SessionApi {
  load(): Promise<
    | { ok: true; view: SessionExercise; serverTime: number | null }
    | { ok: false; unsupportedType: true }
    | { ok: false; failure: SessionError }
  >;
  submit(
    answers: Record<string, unknown>,
    idempotencyKey: string
  ): Promise<
    | { ok: true; attempt: AttemptSummary & { exercise_id: string } }
    | { ok: false; failure: SessionError }
  >;
  grade(
    questionNo: number,
    userAnswer: string,
    idempotencyKey: string
  ): Promise<
    { ok: true; grade: GradeResult } | { ok: false; failure: SessionError }
  >;
  image(
    questionNo: number
  ): Promise<
    { ok: true; dataUrl: string } | { ok: false; failure: SessionError }
  >;
}

function retryAfterSeconds(response: Response): number | null {
  const header = response.headers.get("Retry-After");
  if (header === null) {
    return null;
  }
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function bytesToDataUrl(bytes: Uint8Array, contentType: string): string {
  const chunkSize = 0x2000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    parts.push(
      String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
    );
  }
  return `data:${contentType};base64,${btoa(parts.join(""))}`;
}

async function readBoundedBytes(
  response: Response,
  maxBytes: number
): Promise<Uint8Array | null> {
  const lengthHeader = response.headers.get("Content-Length");
  if (lengthHeader !== null) {
    const trimmed = lengthHeader.trim();
    if (!/^\d+$/.test(trimmed)) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const declared = Number(trimmed);
    if (declared <= 0 || declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
  }
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length > 0 && bytes.length <= maxBytes ? bytes : null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  if (total === 0) {
    return null;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * One JSON request. A network failure, a timeout or an unreadable body has an
 * unknown outcome, so it is reported as retryable rather than as a refusal.
 */
async function request(
  deps: SessionApiDeps,
  path: string,
  init: RequestInit,
  timeoutMs: number = deps.timeoutMs ?? REQUEST_TIMEOUT_MS
): Promise<
  | { ok: true; status: number; body: unknown; serverTime: number | null }
  | { ok: false; failure: SessionError }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await deps.fetchImpl(path, {
      ...init,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    if (!response.ok) {
      const payload = parseErrorPayload(body);
      return {
        ok: false,
        failure: payload
          ? {
              kind: "http",
              status: response.status,
              payload,
              retryAfterSeconds: retryAfterSeconds(response) ?? undefined,
            }
          : { kind: "network" },
      };
    }
    const date = response.headers.get("Date");
    return {
      ok: true,
      status: response.status,
      body,
      serverTime:
        date !== null && !Number.isNaN(Date.parse(date))
          ? Date.parse(date)
          : null,
    };
  } catch {
    return { ok: false, failure: { kind: "network" } };
  } finally {
    clearTimeout(timer);
  }
}

export function createSessionApi(deps: SessionApiDeps): SessionApi {
  const headers = (): Record<string, string> => ({
    Authorization: `Bearer ${deps.token}`,
    Accept: "application/json",
  });

  return {
    async load() {
      const result = await request(deps, "./session/exercise", {
        method: "GET",
        headers: headers(),
      });
      if (!result.ok) {
        return { ok: false, failure: result.failure };
      }
      const parsed = parseSessionExercise(result.body);
      if (parsed.status === "unsupported_type") {
        return { ok: false, unsupportedType: true };
      }
      return parsed.status === "ok"
        ? { ok: true, view: parsed.view, serverTime: result.serverTime }
        : { ok: false, failure: { kind: "network" } };
    },
    async submit(answers, idempotencyKey) {
      const result = await request(deps, "./session/attempts", {
        method: "POST",
        headers: {
          ...headers(),
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ answers }),
      });
      if (!result.ok) {
        return { ok: false, failure: result.failure };
      }
      const envelope = parseAttemptResult(
        typeof result.body === "object" && result.body !== null
          ? (result.body as Record<string, unknown>)["data"]
          : undefined
      );
      if (!envelope) {
        return { ok: false, failure: { kind: "network" } };
      }
      return { ok: true, attempt: envelope };
    },
    async grade(questionNo, userAnswer, idempotencyKey) {
      const result = await request(
        deps,
        "./session/grades",
        {
          method: "POST",
          headers: {
            ...headers(),
            "Content-Type": "application/json",
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({
            question_no: questionNo,
            user_answer: userAnswer,
          }),
        },
        deps.gradeTimeoutMs ?? GRADE_REQUEST_TIMEOUT_MS
      );
      if (!result.ok) {
        return { ok: false, failure: result.failure };
      }
      if (result.status !== 200 && result.status !== 201) {
        return { ok: false, failure: { kind: "network" } };
      }
      const grade = parseGradeResult(
        typeof result.body === "object" && result.body !== null
          ? (result.body as Record<string, unknown>)["data"]
          : undefined,
        questionNo
      );
      if (!grade) {
        return { ok: false, failure: { kind: "network" } };
      }
      return { ok: true, grade };
    },
    async image(questionNo) {
      if (!Number.isInteger(questionNo) || questionNo < 1) {
        return { ok: false, failure: { kind: "network" } };
      }
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        deps.timeoutMs ?? REQUEST_TIMEOUT_MS
      );
      try {
        const response = await deps.fetchImpl(
          `./session/questions/${questionNo}/image`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${deps.token}`,
              Accept: "image/jpeg, image/png, image/webp",
            },
            credentials: "omit",
            cache: "no-store",
            redirect: "error",
            signal: controller.signal,
          }
        );
        if (!response.ok) {
          let body: unknown;
          try {
            body = await response.json();
          } catch {
            body = undefined;
          }
          const payload = parseErrorPayload(body);
          return {
            ok: false,
            failure: payload
              ? {
                  kind: "http",
                  status: response.status,
                  payload,
                  retryAfterSeconds: retryAfterSeconds(response) ?? undefined,
                }
              : { kind: "network" },
          };
        }
        if (response.status !== 200) {
          return { ok: false, failure: { kind: "network" } };
        }
        const contentType = parseImageContentType(
          response.headers.get("Content-Type")
        );
        if (!contentType) {
          await response.body?.cancel().catch(() => undefined);
          return { ok: false, failure: { kind: "network" } };
        }
        const bytes = await readBoundedBytes(
          response,
          deps.imageMaxBytes ?? IMAGE_MAX_BYTES
        );
        if (!bytes) {
          return { ok: false, failure: { kind: "network" } };
        }
        return { ok: true, dataUrl: bytesToDataUrl(bytes, contentType) };
      } catch {
        return { ok: false, failure: { kind: "network" } };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
