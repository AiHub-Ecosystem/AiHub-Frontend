"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  LONG_WRITING_ERROR_LIMITS,
  LONG_WRITING_EXERCISES,
  type WritingTask,
} from "@/data/writing-long-exercise";
import {
  demoEnvironmentHintFromApiKey,
  demoEnvironmentName,
  type DemoEnvironment,
} from "@/lib/demo-environments";
import {
  canRetryAutomatically,
  errorPayload,
  frameForEvent,
  parseFrameMessage,
  reply,
  type FrameSource,
} from "@/lib/writing-practice-relay";

import { useDemoSession } from "../demo-session";

interface StrippedExercise {
  readonly meta: {
    readonly exercise_id?: string;
    readonly type?: string;
    readonly instruction?: string;
  };
  readonly exercise: readonly {
    readonly questions_no: number;
    readonly question_text: string;
    readonly question_image: string | null;
  }[];
  /** Practice-session exercises only; a standalone exercise has no plan. */
  readonly planned_types?: readonly string[];
}

/** The attempt fields the host relays; the stored answers stay out of init. */
interface AttemptSummary {
  readonly attempt_id: unknown;
  readonly status: unknown;
  readonly aggregate: unknown;
  readonly server_receipt_time: unknown;
}

interface OpenExercise {
  readonly exercise: StrippedExercise;
  /** Newest first. */
  readonly attempts: readonly AttemptSummary[];
}

const subscribeToNothing = () => () => {};

// init is capped at 256 KiB, and a learner looks at recent attempts first.
const MAX_INIT_ATTEMPTS = 100;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function summarizeAttempt(value: unknown): AttemptSummary {
  const attempt = asRecord(value);
  return {
    attempt_id: attempt["attempt_id"],
    status: attempt["status"],
    aggregate: asRecord(attempt["verified_score"])["aggregate"] ?? null,
    server_receipt_time: attempt["server_receipt_time"],
  };
}

/**
 * The `init` payload. Long Writing uses the standalone variant: its stored id
 * and history instead of a session plan.
 */
function initPayload({ exercise, attempts }: OpenExercise) {
  const snapshot = { meta: exercise.meta, exercise: exercise.exercise };
  return exercise.meta.type === "long_writing"
    ? {
        variant: "standalone",
        exercise_id: exercise.meta.exercise_id,
        ...snapshot,
        attempts: attempts.slice(0, MAX_INIT_ATTEMPTS),
      }
    : { ...snapshot, planned_types: exercise.planned_types };
}

interface BffError {
  readonly code: string;
  readonly message?: string;
  readonly retryable?: boolean;
  readonly retry_after_ms?: number;
}

interface DemoCredentials {
  readonly apiKey: string;
  readonly environment: string;
  readonly userIdentity: string;
}

async function callPractice(
  credentials: DemoCredentials,
  path: string,
  body?: unknown
) {
  const response = await fetch(`/app/api/demo/writing-practice/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "X-Demo-API-Key": credentials.apiKey,
      "X-Demo-Environment": credentials.environment,
      "X-Demo-User-Identity": credentials.userIdentity,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
        }),
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => null);
  const record =
    typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>)
      : {};
  if (!response.ok) {
    const error = record["error"];
    const failure: BffError =
      typeof error === "object" && error !== null && "code" in error
        ? (error as BffError)
        : { code: `HTTP_${response.status}`, retryable: false };
    throw failure;
  }
  return record["data"] as Record<string, unknown>;
}

export function WritingPracticeDemo({
  embedEnvironments,
}: {
  /** Environments with a configured embed id. */
  readonly embedEnvironments: readonly DemoEnvironment[];
}) {
  const { state, setApiKey, acknowledgeProduction } = useDemoSession();
  const apiKey = state.apiKey;
  const environment =
    demoEnvironmentHintFromApiKey(apiKey.trim()) ?? state.environment;
  // Without an iframe an exercise could be paid for but never answered.
  const isOpen = embedEnvironments.includes(environment);
  // ADR-0018: no Production request before the visitor accepts the charges. The
  // session drops the acknowledgement whenever the key changes.
  const canPractise =
    isOpen && (environment !== "production" || state.productionAcknowledged);
  // The Declared User ID is not a credential: it survives a reload in this
  // tab so the reopened exercise is the same learner's, and a new tab gets a
  // new one. The API key stays memory-only (ADR-0018).
  const [userIdentity, setUserIdentity] = useState(() =>
    typeof window === "undefined"
      ? ""
      : (window.sessionStorage.getItem("writing-practice-identity") ??
        window.crypto.randomUUID())
  );
  const [exerciseIndex, setExerciseIndex] = useState(1);
  const [writingTask, setWritingTask] = useState<WritingTask>(2);
  const [errorCodes, setErrorCodes] = useState<readonly string[]>([]);
  const [reopenId, setReopenId] = useState("");
  const [creating, setCreating] = useState(false);
  const [status, setStatus] = useState("");
  const frame = useRef<HTMLIFrameElement | null>(null);
  const revision = useRef(0);
  const openExercise = useRef<OpenExercise | undefined>(undefined);
  const credentials = useRef({ apiKey, environment, userIdentity });

  useEffect(() => {
    if (userIdentity) {
      window.sessionStorage.setItem("writing-practice-identity", userIdentity);
    }
  }, [userIdentity]);

  useEffect(() => {
    credentials.current = { apiKey, environment, userIdentity };
  }, [apiKey, environment, userIdentity]);

  // An exercise belongs to one environment; the next one's frame must not get it.
  useEffect(() => {
    openExercise.current = undefined;
  }, [environment]);

  // The BFF serves the iframe from this site's own origin (ADR-0028), so the
  // embed origin and the parent origin are the same.
  // Empty while hydrating, so the first render matches the server's.
  const siteOrigin = useSyncExternalStore(
    subscribeToNothing,
    () => window.location.origin,
    () => ""
  );

  const post = useCallback(
    (
      type: string,
      payload: Record<string, unknown>,
      correlationId?: string
    ) => {
      const source: FrameSource = {
        origin: siteOrigin,
        contentWindow: frame.current?.contentWindow ?? null,
      };
      reply(source, type, payload, revision.current, correlationId);
    },
    [siteOrigin]
  );

  const open = useCallback(
    (next: OpenExercise) => {
      openExercise.current = next;
      // A fresh frame starts at revision 0; an already-loaded one gets the
      // new exercise at the next revision.
      revision.current += 1;
      post("init", initPayload(next));
    },
    [post]
  );

  const reopen = useCallback(
    async (exerciseId: string) => {
      const data = await callPractice(
        credentials.current,
        `exercises/${exerciseId}`
      );
      const attempts = Array.isArray(data["attempts"]) ? data["attempts"] : [];
      open({
        exercise: data["exercise"] as StrippedExercise,
        attempts: attempts.map(summarizeAttempt),
      });
      setStatus(`Reopened ${exerciseId} (${attempts.length} attempts).`);
    },
    [open]
  );

  useEffect(() => {
    async function onMessage(event: MessageEvent) {
      const source = frameForEvent(event, [
        {
          origin: siteOrigin,
          contentWindow: frame.current?.contentWindow ?? null,
        },
      ]);
      if (!source) return;
      const parsed = parseFrameMessage(event.data);
      if (parsed.kind === "drop") return;
      if (parsed.kind === "unsupported_version") {
        revision.current = parsed.revision;
        post(
          "error",
          {
            code: "UNSUPPORTED_VERSION",
            message: "Protocol version 1 is required.",
            retryable: false,
            retry_after_ms: null,
          },
          parsed.messageId
        );
        return;
      }
      const envelope = parsed.message;
      const payload = envelope.payload;
      const exerciseId =
        typeof payload["exercise_id"] === "string"
          ? payload["exercise_id"]
          : openExercise.current?.exercise.meta.exercise_id;

      if (envelope.type === "ready") {
        if (openExercise.current) open(openExercise.current);
        return;
      }

      if (envelope.type === "resize") {
        const height = payload["height"];
        if (typeof height === "number" && frame.current) {
          frame.current.style.height = `${Math.ceil(height)}px`;
        }
        return;
      }

      if (
        envelope.type !== "grade.request" &&
        envelope.type !== "attempt.submit.request"
      ) {
        return;
      }
      const idempotencyKey = payload["idempotency_key"];
      if (exerciseId === undefined || typeof idempotencyKey !== "string") {
        post(
          "error",
          errorPayload({
            code: "INVALID_REQUEST",
            message: "Malformed practice request.",
            retryable: false,
          }),
          envelope.message_id
        );
        return;
      }
      const isGrade = envelope.type === "grade.request";
      try {
        const data = await callPractice(
          credentials.current,
          isGrade ? "grades" : "attempts",
          isGrade
            ? {
                exerciseId,
                questionNo: payload["question_no"],
                userAnswer: payload["user_answer"],
                idempotencyKey,
              }
            : {
                exerciseId,
                attemptKey: idempotencyKey,
                answers: payload["answers"],
                ...(typeof payload["duration_ms"] === "number"
                  ? { durationMs: payload["duration_ms"] }
                  : {}),
              }
        );
        const verified = asRecord(data["verified_score"]);
        const opened = openExercise.current;
        if (!isGrade && opened?.exercise.meta.exercise_id === exerciseId) {
          // Kept for a frame that reloads and asks for init again.
          openExercise.current = {
            ...opened,
            attempts: [
              summarizeAttempt(data),
              ...opened.attempts.filter(
                (item) => item.attempt_id !== data["attempt_id"]
              ),
            ],
          };
        }
        post(
          isGrade ? "grade.result" : "attempt.submit.result",
          isGrade
            ? {
                grade_id: data["grade_id"],
                score: data["score"],
                comment: data["feedback"],
              }
            : {
                attempt_id: data["attempt_id"],
                correct_count: verified["correct_count"],
                total: verified["total"],
                aggregate: verified["aggregate"],
                status: data["status"],
                server_receipt_time: data["server_receipt_time"],
              },
          envelope.message_id
        );
        setStatus(isGrade ? "Graded." : "Attempt stored.");
      } catch (error) {
        const failure = error as BffError;
        post("error", errorPayload(failure), envelope.message_id);
        const code: string = failure.code;
        setStatus(
          canRetryAutomatically(failure)
            ? `Failed: ${code}; you can try again.`
            : `${code}: retrying will not help; change the answer or session.`
        );
      }
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [siteOrigin, post, open]);

  // Reload recovery: replay pending operations, then reopen the stored
  // exercise; the session UUID and keys live on the BFF, not here.
  useEffect(() => {
    if (!canPractise || !apiKey || !userIdentity) return;
    let cancelled = false;
    (async () => {
      try {
        const recovered = await callPractice(
          credentials.current,
          "session",
          {}
        );
        const exerciseId = recovered["exercise_id"];
        if (!cancelled && typeof exerciseId === "string") {
          await reopen(exerciseId);
        }
      } catch {
        // No session yet is the normal first visit.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canPractise, apiKey, userIdentity, reopen]);

  async function create(path: string, body: Record<string, unknown>) {
    setStatus("Creating…");
    setCreating(true);
    try {
      const data = await callPractice(credentials.current, path, body);
      const exercise = data as unknown as StrippedExercise;
      open({ exercise, attempts: [] });
      setStatus(`Exercise ready: ${exercise.meta.exercise_id ?? "(none)"}`);
    } catch (error) {
      setStatus(`Exercise creation failed: ${(error as BffError).code}`);
    } finally {
      setCreating(false);
    }
  }

  const longErrors = LONG_WRITING_EXERCISES[writingTask].errors;
  const canCreateLong =
    canPractise &&
    !creating &&
    errorCodes.length >= LONG_WRITING_ERROR_LIMITS.min &&
    errorCodes.length <= LONG_WRITING_ERROR_LIMITS.max;

  return (
    <div className="aihub">
      <main className="aihub-shell">
        <nav className="aihub-crumbs-static">
          <Link href="/demo">Demo</Link>
          <span aria-hidden="true">/</span>
          <span>Writing practice</span>
        </nav>
        <div className="aihub-split">
          <div className="aihub-split-left">
            <h1 className="aihub-title">Writing practice</h1>
            <p className="aihub-sublabel writing-practice-intro">
              Create an exercise here, then answer it in the iframe. The iframe
              never receives the API key, answer keys or rubrics.
            </p>

            <div className="aihub-fieldset">
              <label className="aihub-fieldset-label" htmlFor="wp-api-key">
                API key
              </label>
              <input
                id="wp-api-key"
                className="aihub-select"
                type="password"
                autoComplete="off"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
              />
            </div>
            {isOpen && environment === "production" && (
              <div className="aihub-callout writing-practice-billing">
                <p>
                  This is a Production key. Creating and grading exercises can
                  incur real charges for your organization.
                </p>
                <label className="aihub-check">
                  <input
                    type="checkbox"
                    checked={state.productionAcknowledged}
                    disabled={state.productionAcknowledged}
                    onChange={acknowledgeProduction}
                  />
                  I understand that these requests can incur real charges.
                </label>
              </div>
            )}
            <div className="aihub-fieldset">
              <label className="aihub-fieldset-label" htmlFor="wp-user-id">
                Declared User ID
              </label>
              <input
                id="wp-user-id"
                className="aihub-select"
                value={userIdentity}
                onChange={(event) => setUserIdentity(event.target.value)}
              />
            </div>

            <section className="writing-practice-group">
              <h2 className="aihub-category-name">Long Writing</h2>
              <div className="aihub-fieldset">
                <label className="aihub-fieldset-label" htmlFor="wp-task">
                  Writing task
                </label>
                <select
                  id="wp-task"
                  className="aihub-select"
                  value={writingTask}
                  onChange={(event) => {
                    setWritingTask(event.target.value === "1" ? 1 : 2);
                    setErrorCodes([]);
                  }}
                >
                  <option value={1}>Task 1</option>
                  <option value={2}>Task 2</option>
                </select>
              </div>
              <fieldset className="aihub-fieldset">
                <legend className="aihub-fieldset-label">
                  Errors to practise{" "}
                  <span className="aihub-fieldset-hint">
                    (choose {LONG_WRITING_ERROR_LIMITS.min} to{" "}
                    {LONG_WRITING_ERROR_LIMITS.max})
                  </span>
                </legend>
                <div className="writing-practice-checks">
                  {longErrors.map((error) => (
                    <label className="aihub-check" key={error.errorCode}>
                      <input
                        type="checkbox"
                        checked={errorCodes.includes(error.errorCode)}
                        onChange={(event) =>
                          setErrorCodes(
                            event.target.checked
                              ? [...errorCodes, error.errorCode]
                              : errorCodes.filter(
                                  (code) => code !== error.errorCode
                                )
                          )
                        }
                      />
                      {error.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <button
                type="button"
                className="aihub-btn aihub-btn--accent"
                disabled={!canCreateLong}
                onClick={() =>
                  create("long-writing-exercises", { writingTask, errorCodes })
                }
              >
                Create Long Writing exercise
              </button>
            </section>

            <section className="writing-practice-group">
              <h2 className="aihub-category-name">Practice session</h2>
              <label className="aihub-fieldset-label" htmlFor="wp-index">
                Exercise index
              </label>
              <div className="writing-practice-row">
                <input
                  id="wp-index"
                  className="aihub-select"
                  type="number"
                  min={1}
                  value={exerciseIndex}
                  onChange={(event) =>
                    setExerciseIndex(Number(event.target.value))
                  }
                />
                <button
                  type="button"
                  className="aihub-btn aihub-btn--ghost"
                  disabled={!canPractise || creating}
                  onClick={() =>
                    create("exercises", {
                      exerciseIndex,
                      topic: "Environment",
                      writingTask: 2,
                      criterion: "coherence_cohesion",
                      errorCode: "CC03",
                    })
                  }
                >
                  Create or reopen
                </button>
              </div>
            </section>

            <section className="writing-practice-group">
              <h2 className="aihub-category-name">Saved exercise</h2>
              <label className="aihub-fieldset-label" htmlFor="wp-reopen">
                Exercise ID
              </label>
              <div className="writing-practice-row">
                <input
                  id="wp-reopen"
                  className="aihub-select"
                  value={reopenId}
                  onChange={(event) => setReopenId(event.target.value.trim())}
                />
                <button
                  type="button"
                  className="aihub-btn aihub-btn--ghost"
                  disabled={!canPractise || creating || reopenId === ""}
                  onClick={() =>
                    reopen(reopenId).catch((error: BffError) =>
                      setStatus(`Reopen failed: ${error.code}`)
                    )
                  }
                >
                  Reopen by ID
                </button>
              </div>
            </section>
          </div>

          <div className="aihub-split-right">
            <p role="status" className="aihub-callout writing-practice-status">
              {status}
            </p>
            {!isOpen ? (
              <p>
                Writing practice is not open for{" "}
                {demoEnvironmentName(environment)} API keys yet.
              </p>
            ) : !canPractise ? (
              <p>Confirm the Production charges to start practising.</p>
            ) : (
              // The parent origin exists only in the browser; a server-rendered
              // URL would carry an empty `parent` and the bundle refuses to load.
              siteOrigin && (
                <iframe
                  ref={(element) => {
                    frame.current = element;
                  }}
                  title="Writing practice exercise"
                  src={`/app/embed/${environment}/writing-micro/v1/index.html?parent=${encodeURIComponent(siteOrigin)}`}
                  // Without allow-same-origin the frame's origin is opaque and the
                  // exact-origin checks on both sides would refuse every message.
                  // Served from this origin the sandbox does not isolate it, so the
                  // bundle is trusted like the site's own scripts (ADR-0028).
                  sandbox="allow-scripts allow-same-origin"
                  className="writing-practice-frame"
                  style={{ height: 480 }}
                />
              )
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
