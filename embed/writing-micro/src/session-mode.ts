/**
 * Session mode wiring (ADR-0283). It owns the pieces the relay mode does not:
 * the load, the retry button, the once-only expiry warning, and the two
 * messages the host may receive. Session, render and validation are reused,
 * never copied.
 */
import {
  describeSessionFailure,
  type SessionError,
} from "./embed-session.js";
import type { SessionApi } from "./session-api.js";
import { Session, type SessionView } from "./session.js";
import { PROTOCOL, PROTOCOL_VERSION, createMessageId } from "./protocol.js";

export const RETRYABLE_LOAD_TEXT =
  "We could not load this exercise. Check your connection and try again.";
export const UNSUPPORTED_TYPE_TEXT = "This exercise cannot be opened here.";
export const EXPIRY_WARNING_LEAD_MS = 5 * 60 * 1000;
export const EXPIRY_WARNING_TEXT =
  "This exercise closes soon. Submit your attempt before the session ends.";

/** Post to the parent; only `resize` and `attempt.completed` leave the frame. */
export type PostToParent = (message: Record<string, unknown>) => void;

export interface SessionModeDeps {
  readonly api: SessionApi;
  readonly view: SessionView;
  readonly post: PostToParent;
  readonly revision: () => number;
  /** Called instead of a notice when a load fails, so a retry can be offered. */
  readonly onLoadFailed?: (text: string, canRetry: boolean) => void;
  readonly now?: () => number;
  readonly schedule?: (delayMs: number, callback: () => void) => unknown;
}

export interface SessionMode {
  readonly session: Session;
  /** Loads the exercise; the retry button calls it again. */
  load(): void;
}

function makeMessage(
  type: string,
  revision: number,
  payload: Record<string, unknown>
): Record<string, unknown> {
  return {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type,
    message_id: createMessageId(),
    revision,
    payload,
  };
}

function isUnauthorized(failure: SessionError): boolean {
  return failure.kind === "http" && failure.status === 401;
}

/**
 * Builds the Session and its load loop. A submit turns into the POST and the
 * reply comes back through `session.accept`, so the idempotency key, the
 * open-submit guard and the answer validation stay in Session.
 */
export function createSessionMode(deps: SessionModeDeps): SessionMode {
  const now = deps.now ?? (() => Date.now());
  const schedule =
    deps.schedule ??
    ((delay, callback) => setTimeout(callback, delay) as unknown);
  /** Correlation id of the open submit, so a reply finds its request. */
  let openSubmit: { correlationId: string; key: string } | null = null;
  let expiryWarned = false;
  let stopped = false;

  const session = new Session(
    (type, payload) => {
      if (type !== "attempt.submit.request") {
        // Only a submit reaches the transport: session mode grades nothing.
        return undefined;
      }
      const key = payload["idempotency_key"];
      if (typeof key !== "string" || key === "" || openSubmit) {
        return undefined;
      }
      const correlationId = createMessageId();
      openSubmit = { correlationId, key };
      void submit(
        payload["answers"] as Record<string, unknown>,
        key,
        correlationId
      );
      return correlationId;
    },
    deps.view
  );

  async function submit(
    answers: Record<string, unknown>,
    key: string,
    correlationId: string
  ): Promise<void> {
    const result = await deps.api.submit(answers, key);
    if (openSubmit?.correlationId !== correlationId) {
      // A newer submit replaced this one; its outcome is already handled.
      return;
    }
    openSubmit = null;
    if (result.ok) {
      const attempt = result.attempt;
      deps.post(
        makeMessage("attempt.completed", deps.revision(), {
          exercise_id: attempt.exercise_id,
          attempt_id: attempt.attempt_id,
        })
      );
      session.accept(
        "attempt.submit.result",
        0,
        {
          attempt_id: attempt.attempt_id,
          exercise_id: attempt.exercise_id,
          status: attempt.status,
          score: attempt.score,
          server_receipt_time: attempt.server_receipt_time,
        },
        correlationId
      );
      return;
    }
    const failure = result.failure;
    if (isUnauthorized(failure)) {
      stopped = true;
      session.close();
    }
    const described = describeSessionFailure(failure);
    session.accept(
      "error",
      0,
      {
        message: described.text,
        code:
          failure.kind === "http"
            ? String(failure.payload["code"] ?? "ERROR")
            : "NETWORK_ERROR",
        retryable: described.retryable,
        ...(failure.kind === "http" &&
        typeof failure.payload["retry_after_ms"] === "number"
          ? { retry_after_ms: failure.payload["retry_after_ms"] }
          : {}),
      },
      correlationId
    );
  }

  function warnExpirySoon(expiresAt: Date | null): void {
    if (expiryWarned || !expiresAt || Number.isNaN(expiresAt.getTime())) {
      return;
    }
    expiryWarned = true;
    const remaining = expiresAt.getTime() - now() - EXPIRY_WARNING_LEAD_MS;
    if (remaining <= 0) {
      // Inside the window already: warn once now rather than never.
      deps.view.notice(EXPIRY_WARNING_TEXT);
      return;
    }
    schedule(remaining, () => {
      if (!stopped) {
        deps.view.notice(EXPIRY_WARNING_TEXT);
      }
    });
  }

  return {
    session,
    load() {
      if (stopped) {
        return;
      }
      deps.view.notice("Loading your exercise…");
      void (async () => {
        const result = await deps.api.load();
        if (stopped) {
          return;
        }
        if (!result.ok) {
          if ("unsupportedType" in result) {
            stopped = true;
            (deps.onLoadFailed ?? deps.view.notice)(UNSUPPORTED_TYPE_TEXT, false);
            return;
          }
          const failure = result.failure;
          const described = describeSessionFailure(failure);
          if (isUnauthorized(failure)) {
            stopped = true;
            session.close();
          }
          const text = described.retryable ? RETRYABLE_LOAD_TEXT : described.text;
          if (deps.onLoadFailed) {
            deps.onLoadFailed(text, described.retryable);
          } else {
            deps.view.notice(text);
          }
          return;
        }
        const view = result.view;
        session.open(
          view.snapshot,
          String(view.snapshot.meta["exercise_id"]),
          view.attempts
        );
        warnExpirySoon(view.expiresAt);
      })();
    },
  };
}
