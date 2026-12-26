/**
 * The only module that talks to AIHUB in session mode. `fetch` is passed in,
 * so the unit tests run without a network; every URL is relative and the
 * token appears in nothing but the Authorization header.
 */
import {
  parseAttemptResult,
  parseErrorPayload,
  parseSessionExercise,
  type SessionError,
  type SessionExercise,
} from "./embed-session.js";
import type { AttemptSummary } from "./types.js";

export type FetchLike = (
  input: string,
  init: RequestInit
) => Promise<Response>;

/** Bounds one call, so a stalled response cannot hold the frame open. */
export const REQUEST_TIMEOUT_MS = 15_000;

export interface SessionApiDeps {
  readonly fetchImpl: FetchLike;
  readonly token: string;
  /** Bounds how long a stalled request may hold the learner's attempt. */
  readonly timeoutMs?: number;
}

export interface SessionApi {
  load(): Promise<
    | ({ ok: true; view: SessionExercise } & { serverTime: number | null })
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
}

function retryAfterSeconds(response: Response): number | null {
  const header = response.headers.get("Retry-After");
  if (header === null) {
    return null;
  }
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

/**
 * One request. A network failure, a timeout or an unreadable body has an
 * unknown outcome, so it is reported as retryable rather than as a refusal.
 */
async function request(
  deps: SessionApiDeps,
  path: string,
  init: RequestInit
): Promise<
  | { ok: true; body: unknown; serverTime: number | null }
  | { ok: false; failure: SessionError }
> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    deps.timeoutMs ?? REQUEST_TIMEOUT_MS
  );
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
      body,
      serverTime: date !== null && !Number.isNaN(Date.parse(date)) ? Date.parse(date) : null,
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
        headers: { ...headers(), "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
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
  };
}
