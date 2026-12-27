/**
 * Session mode wiring (ADR-0283). It owns the pieces the relay mode does not:
 * the load, the retry button, the once-only expiry warning, and the two
 * messages the host may receive. Session, render and validation are reused,
 * never copied.
 */
import { describeSessionFailure, type SessionError } from "./embed-session.js";
import type { SessionApi } from "./session-api.js";
import { Session, type SessionView } from "./session.js";
import { createMessageId } from "./protocol.js";
import type { Send } from "./envelope.js";

export const RETRYABLE_LOAD_TEXT =
  "We could not load this exercise. Check your connection and try again.";
export const UNSUPPORTED_TYPE_TEXT = "This exercise cannot be opened here.";
export const EXPIRY_WARNING_LEAD_MS = 5 * 60 * 1000;
export const EXPIRY_WARNING_TEXT =
  "This exercise closes soon. Submit your attempt before the session ends.";
export const EXPIRED_TEXT =
  "This practice session has ended. Reopen the exercise from the page it came from.";

export interface SessionModeDeps {
  readonly api: SessionApi;
  readonly view: SessionView;
  readonly send: Send;
  /** Called instead of a notice when a load fails, so a retry can be offered. */
  readonly onLoadFailed: (text: string, canRetry: boolean) => void;
  readonly now?: () => number;
  readonly schedule?: (delayMs: number, callback: () => void) => unknown;
}

export interface SessionMode {
  readonly session: Session;
  /** Loads the exercise; the retry button calls it again. */
  load(): void;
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
  let openSubmit: string | null = null;
  /** Questions with a grade call in flight, so a double click cannot spend twice. */
  const openGrades = new Set<number>();
  let sessionExerciseId: string | null = null;
  /** A load in flight, so a slower second one cannot erase typed answers. */
  let loading = false;
  let expiryWarned = false;
  let stopped = false;

  const session = new Session((type, payload) => {
    if (type === "attempt.submit.request") {
      const key = payload["idempotency_key"];
      if (typeof key !== "string" || key === "" || openSubmit !== null) {
        return undefined;
      }
      const correlationId = createMessageId();
      openSubmit = correlationId;
      void submit(
        payload["answers"] as Record<string, unknown>,
        key,
        correlationId
      );
      return correlationId;
    }
    if (type === "grade.request") {
      const key = payload["idempotency_key"];
      const questionNo = payload["question_no"];
      const userAnswer = payload["user_answer"];
      if (
        typeof key !== "string" ||
        key === "" ||
        typeof questionNo !== "number" ||
        typeof userAnswer !== "string" ||
        openGrades.has(questionNo)
      ) {
        return undefined;
      }
      const correlationId = createMessageId();
      openGrades.add(questionNo);
      void grade(questionNo, userAnswer, key, correlationId);
      return correlationId;
    }
    return undefined;
  }, deps.view);

  function acceptFailure(
    failure: SessionError,
    action: "submit" | "grade",
    correlationId: string
  ): void {
    if (isUnauthorized(failure)) {
      stopped = true;
      session.close();
    }
    const described = describeSessionFailure(failure, action);
    session.accept(
      "error",
      0,
      {
        message: stopped ? EXPIRED_TEXT : described.text,
        code:
          failure.kind === "http"
            ? String(failure.payload["code"] ?? "ERROR")
            : "NETWORK_ERROR",
        retryable: !stopped && described.retryable,
        ...(failure.kind === "http" &&
        typeof failure.payload["retry_after_ms"] === "number"
          ? { retry_after_ms: failure.payload["retry_after_ms"] }
          : {}),
      },
      correlationId
    );
  }

  async function submit(
    answers: Record<string, unknown>,
    key: string,
    correlationId: string
  ): Promise<void> {
    let result: Awaited<ReturnType<SessionApi["submit"]>>;
    try {
      result = await deps.api.submit(answers, key);
    } finally {
      openSubmit = null;
    }
    if (result.ok) {
      const attempt = result.attempt;
      deps.send("attempt.completed", {
        exercise_id: attempt.exercise_id,
        attempt_id: attempt.attempt_id,
      });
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
    acceptFailure(result.failure, "submit", correlationId);
  }

  async function grade(
    questionNo: number,
    userAnswer: string,
    key: string,
    correlationId: string
  ): Promise<void> {
    let result: Awaited<ReturnType<SessionApi["grade"]>>;
    try {
      result = await deps.api.grade(questionNo, userAnswer, key);
    } finally {
      openGrades.delete(questionNo);
    }
    if (result.ok) {
      const graded = result.grade;
      if (
        sessionExerciseId !== null &&
        graded.exercise_id !== sessionExerciseId
      ) {
        acceptFailure({ kind: "network" }, "grade", correlationId);
        return;
      }
      session.accept(
        "grade.result",
        0,
        {
          question_no: graded.question_no,
          score: graded.score,
          comment: graded.feedback,
        },
        correlationId
      );
      return;
    }
    acceptFailure(result.failure, "grade", correlationId);
  }

  async function loadImage(questionNo: number, alt: string): Promise<void> {
    if (stopped) {
      deps.view.image?.(questionNo, null, alt);
      return;
    }
    const result = await deps.api.image(questionNo);
    if (result.ok) {
      deps.view.image?.(questionNo, result.dataUrl, alt);
      return;
    }
    deps.view.image?.(questionNo, null, alt);
    if (isUnauthorized(result.failure) && !stopped) {
      stopped = true;
      session.close();
      deps.view.notice(EXPIRED_TEXT);
    }
  }

  function warnExpiry(): void {
    if (!expiryWarned && !stopped) {
      expiryWarned = true;
      deps.view.notice(EXPIRY_WARNING_TEXT);
    }
  }

  function expire(): void {
    if (stopped) {
      return;
    }
    stopped = true;
    session.close();
    deps.view.notice(EXPIRED_TEXT);
  }

  /**
   * Uses the server clock (from the load response's `Date` header, falling back
   * to the local clock) to decide when to warn and when to stop the session.
   */
  function watchExpiry(
    expiresAt: Date | null,
    serverTime: number | null
  ): void {
    if (!expiresAt || Number.isNaN(expiresAt.getTime())) {
      return;
    }
    const offset =
      serverTime !== null && Number.isFinite(serverTime)
        ? serverTime - now()
        : 0;
    const msLeft = expiresAt.getTime() - now() - offset;
    if (msLeft <= 0) {
      expire();
      return;
    }
    const warnIn = msLeft - EXPIRY_WARNING_LEAD_MS;
    if (warnIn > 0) {
      schedule(warnIn, warnExpiry);
    } else {
      warnExpiry();
    }
    schedule(msLeft, expire);
  }

  return {
    session,
    load() {
      if (stopped || loading) {
        return;
      }
      loading = true;
      deps.view.notice("Loading your exercise…");
      void (async () => {
        try {
          const result = await deps.api.load();
          if (stopped) {
            return;
          }
          if (!result.ok) {
            if ("unsupportedType" in result) {
              stopped = true;
              deps.onLoadFailed(UNSUPPORTED_TYPE_TEXT, false);
              return;
            }
            const failure = result.failure;
            const described = describeSessionFailure(failure);
            if (isUnauthorized(failure)) {
              stopped = true;
              session.close();
            }
            // Only a network failure has no learner text of its own; an HTTP
            // failure keeps what the backend said, wait time included.
            deps.onLoadFailed(
              failure.kind === "network" ? RETRYABLE_LOAD_TEXT : described.text,
              described.retryable
            );
            return;
          }
          const view = result.view;
          sessionExerciseId = String(view.snapshot.meta["exercise_id"]);
          session.open(view.snapshot, sessionExerciseId, view.attempts);
          watchExpiry(view.expiresAt, result.serverTime);
          for (const question of view.snapshot.exercise) {
            if (question.has_image === true) {
              void loadImage(question.questions_no, question.question_text);
            }
          }
        } finally {
          loading = false;
        }
      })();
    },
  };
}
