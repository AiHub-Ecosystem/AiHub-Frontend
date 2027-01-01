"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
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
import { PreviewSelector } from "./preview-selector";
import {
  MOCK_GRADE,
  MOCK_SUBMISSION,
  PREVIEWS,
  previewPayload,
  type Preview,
} from "./previews";
import type { ExerciseType } from "@/embed/writing-micro/src/types";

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
  readonly generation: number;
  readonly exercise: StrippedExercise;
  /** Newest first. */
  readonly attempts: readonly AttemptSummary[];
}

type LeaveExerciseTransition =
  | { readonly kind: "select-preview"; readonly preview: Preview }
  | { readonly kind: "clear-key" }
  | {
      readonly kind: "create-live";
      readonly path: string;
      readonly body: Record<string, unknown>;
    };
/** Where a message shows: beside the control that caused it, or the exercise. */
type StatusPlace = "create" | "open" | "exercise";
type PracticeRequestType = "grade.request" | "attempt.submit.request";

interface PracticeRequest {
  readonly path: "grades" | "attempts";
  readonly body: Record<string, unknown>;
}

const UNSUPPORTED_VERSION_ERROR = errorPayload({
  code: "UNSUPPORTED_VERSION",
  message: "Protocol version 1 is required.",
  retryable: false,
});

const INVALID_REQUEST_ERROR = errorPayload({
  code: "INVALID_REQUEST",
  message: "Malformed practice request.",
  retryable: false,
});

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

function isPracticeRequestType(type: string): type is PracticeRequestType {
  return type === "grade.request" || type === "attempt.submit.request";
}

function buildPracticeRequest(
  isGrade: boolean,
  exerciseId: string | undefined,
  payload: Record<string, unknown>
): PracticeRequest | null {
  const idempotencyKey = payload["idempotency_key"];
  if (
    exerciseId === undefined ||
    (payload["exercise_id"] !== undefined &&
      payload["exercise_id"] !== exerciseId) ||
    typeof idempotencyKey !== "string"
  ) {
    return null;
  }
  if (isGrade) {
    return {
      path: "grades",
      body: {
        exerciseId,
        questionNo: payload["question_no"],
        userAnswer: payload["user_answer"],
        idempotencyKey,
      },
    };
  }
  return {
    path: "attempts",
    body: {
      exerciseId,
      attemptKey: idempotencyKey,
      answers: payload["answers"],
      ...(typeof payload["duration_ms"] === "number"
        ? { durationMs: payload["duration_ms"] }
        : {}),
    },
  };
}

function formatPracticeResult(
  isGrade: boolean,
  data: Record<string, unknown>
): Record<string, unknown> {
  if (isGrade) {
    return {
      grade_id: data["grade_id"],
      score: data["score"],
      comment: data["feedback"],
    };
  }
  const verified = asRecord(data["verified_score"]);
  return {
    attempt_id: data["attempt_id"],
    correct_count: verified["correct_count"],
    total: verified["total"],
    aggregate: verified["aggregate"],
    status: data["status"],
    server_receipt_time: data["server_receipt_time"],
  };
}

function practiceFailureStatus(error: BffError): string {
  const code: string = error.code;
  return canRetryAutomatically(error)
    ? `Failed: ${code}; you can try again.`
    : `${code}: retrying will not help; change the answer or session.`;
}

function StatusLine({ text }: { readonly text: string }) {
  return (
    <p role="status" className="aihub-callout writing-practice-status">
      {text}
    </p>
  );
}

function resizeFrame(
  element: HTMLIFrameElement | null,
  payload: Record<string, unknown>
) {
  const height = payload["height"];
  if (typeof height === "number" && element) {
    element.style.height = `${Math.ceil(height)}px`;
  }
}

export function WritingPracticeDemo({
  embedEnvironments,
}: {
  /** Environments with a configured embed id. */
  readonly embedEnvironments: readonly DemoEnvironment[];
}) {
  const { state, setApiKey, acknowledgeProduction } = useDemoSession();
  const apiKey = state.apiKey;
  const hasKey = apiKey.trim() !== "";
  const environment =
    demoEnvironmentHintFromApiKey(apiKey.trim()) ?? state.environment;
  // Without an iframe an exercise could be paid for but never answered.
  const isOpen = embedEnvironments.includes(environment);
  // ADR-0018: no Production request before the visitor accepts the charges. The
  // session drops the acknowledgement whenever the key changes.
  const canPractise =
    hasKey &&
    isOpen &&
    (environment !== "production" || state.productionAcknowledged);
  const canPreview = embedEnvironments.includes("sandbox");
  const [selection, setSelection] = useState<Preview | OpenExercise | null>(
    null
  );
  // An explicit preview stays local even when the visitor enters a Production key.
  const defaultPreview = hasKey ? null : PREVIEWS[0];
  const preview = selection && "type" in selection ? selection : defaultPreview;
  const opened =
    selection &&
    "exercise" in selection &&
    selection.generation === state.generation &&
    canPractise
      ? selection
      : null;
  const [pendingTransition, setPendingTransition] =
    useState<LeaveExerciseTransition | null>(null);
  const transitionTrigger = useRef<HTMLElement>(null);
  const frameEnvironment = preview ? "sandbox" : environment;
  const canLoadFrame = preview ? canPreview : canPractise;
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
  const [liveExerciseType, setLiveExerciseType] = useState<ExerciseType>(
    "multiple_choice_single"
  );
  const [microErrorCode, setMicroErrorCode] = useState(
    LONG_WRITING_EXERCISES[2].errors[0]!.errorCode
  );
  const [errorCodes, setErrorCodes] = useState<readonly string[]>([]);
  const [reopenId, setReopenId] = useState("");
  const [creating, setCreating] = useState(false);
  const [status, setStatusMessage] = useState<{
    readonly text: string;
    readonly place: StatusPlace;
  }>({ text: "", place: "exercise" });
  const setStatus = useCallback(
    (text: string, place: StatusPlace = "exercise") =>
      setStatusMessage({ text, place }),
    []
  );
  const statusAt = (place: StatusPlace) =>
    status.place === place ? status.text : "";
  const exerciseHeading = useRef<HTMLHeadingElement>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const readyFrame = useRef<Window | null>(null);
  const revision = useRef(0);
  // A late create or session recovery must never replace a newer selection.
  const loadVersion = useRef(0);
  const credentials = useRef({ apiKey, environment, userIdentity });

  useEffect(() => {
    if (userIdentity) {
      window.sessionStorage.setItem("writing-practice-identity", userIdentity);
    }
  }, [userIdentity]);

  useEffect(() => {
    credentials.current = { apiKey, environment, userIdentity };
    loadVersion.current += 1;
  }, [apiKey, environment, userIdentity]);

  // The BFF serves the iframe from this site's own origin (ADR-0028), so the
  // embed origin and the parent origin are the same.
  // Empty while hydrating, so the first render matches the server's.
  const siteOrigin = useSyncExternalStore(
    subscribeToNothing,
    () => window.location.origin,
    () => ""
  );

  /** The exercise opens above the controls, often outside the viewport. */
  const revealExercise = useCallback(() => {
    exerciseHeading.current?.focus({ preventScroll: true });
    // Instant: during a smooth scroll a click lands on whatever moved under it.
    exerciseHeading.current?.scrollIntoView({
      block: "start",
      behavior: "instant",
    });
  }, []);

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

  const initializeFrame = useEffectEvent(() => {
    if (frame.current?.contentWindow !== readyFrame.current) return;
    const payload = preview
      ? previewPayload(preview)
      : opened && initPayload(opened);
    if (!payload) return;
    revision.current += 1;
    post("init", payload);
  });

  // A stored attempt updates the next init, without clearing the current result.
  useEffect(() => {
    initializeFrame();
  }, [preview, opened?.exercise]);

  function applyTransition(transition: LeaveExerciseTransition) {
    loadVersion.current += 1;
    setStatus("");
    setPendingTransition(null);
    if (transition.kind === "clear-key") {
      setApiKey("");
      setSelection(null);
    } else if (transition.kind === "select-preview") {
      setSelection(transition.preview);
    } else {
      // The open exercise stays until its replacement exists.
      void create(transition.path, transition.body, "create");
    }
  }

  function requestTransition(
    transition: LeaveExerciseTransition,
    trigger: HTMLElement
  ) {
    if (!opened) return applyTransition(transition);
    transitionTrigger.current = trigger;
    setPendingTransition(transition);
  }

  const reopen = useCallback(
    async (exerciseId: string, requested = false) => {
      const version = ++loadVersion.current;
      if (requested) setStatus("Opening…", "open");
      const data = await callPractice(
        credentials.current,
        `exercises/${exerciseId}`
      ).catch((error: BffError) => {
        if (version === loadVersion.current)
          setStatus(
            `Reopen failed: ${error.code}`,
            requested ? "open" : "exercise"
          );
      });
      if (!data || version !== loadVersion.current) return;
      const attempts = Array.isArray(data["attempts"]) ? data["attempts"] : [];
      const exercise = data["exercise"] as StrippedExercise;
      setSelection({
        generation: state.generation,
        exercise,
        attempts: attempts.map(summarizeAttempt),
      });
      setStatus(
        exercise.meta.type === "long_writing"
          ? `Reopened ${exerciseId} (${attempts.length} attempts).`
          : `Reopened ${exerciseId}.`
      );
      // Session recovery runs while the visitor types a key; do not move them.
      if (requested) revealExercise();
    },
    [state.generation, setStatus, revealExercise]
  );

  useEffect(() => {
    async function sendPracticeRequest(
      currentOpened: OpenExercise,
      type: PracticeRequestType,
      messageId: string,
      payload: Record<string, unknown>,
      isCurrent: () => boolean
    ) {
      const isGrade = type === "grade.request";
      const resultType = isGrade ? "grade.result" : "attempt.submit.result";
      const request = buildPracticeRequest(
        isGrade,
        currentOpened.exercise.meta.exercise_id,
        payload
      );
      if (!request) {
        post("error", INVALID_REQUEST_ERROR, messageId);
        return;
      }
      try {
        const data = await callPractice(
          credentials.current,
          request.path,
          request.body
        );
        if (!isCurrent()) return;
        if (!isGrade) {
          // Kept for a frame that reloads and asks for init again.
          setSelection({
            ...currentOpened,
            attempts: [
              summarizeAttempt(data),
              ...currentOpened.attempts.filter(
                (item) => item.attempt_id !== data["attempt_id"]
              ),
            ],
          });
        }
        post(resultType, formatPracticeResult(isGrade, data), messageId);
        setStatus(isGrade ? "Graded." : "Attempt stored.");
      } catch (error) {
        if (!isCurrent()) return;
        const failure = error as BffError;
        post("error", errorPayload(failure), messageId);
        setStatus(practiceFailureStatus(failure));
      }
    }

    function replyPreview(type: PracticeRequestType, messageId: string) {
      const isGrade = type === "grade.request";
      post(
        isGrade ? "grade.result" : "attempt.submit.result",
        isGrade ? MOCK_GRADE : MOCK_SUBMISSION,
        messageId
      );
    }

    function onMessage(event: MessageEvent) {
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
        reply(
          source,
          "error",
          UNSUPPORTED_VERSION_ERROR,
          parsed.revision,
          parsed.messageId
        );
        return;
      }
      const { message } = parsed;
      if (message.type === "ready") {
        readyFrame.current = frame.current?.contentWindow ?? null;
        initializeFrame();
        return;
      }
      if (message.type === "resize") {
        resizeFrame(frame.current, message.payload);
        return;
      }
      if (!isPracticeRequestType(message.type)) return;
      const isCurrent = () =>
        event.source === frame.current?.contentWindow &&
        message.revision === revision.current;
      if (!isCurrent()) return;
      if (preview) return replyPreview(message.type, message.message_id);
      if (!opened) return;
      void sendPracticeRequest(
        opened,
        message.type,
        message.message_id,
        message.payload,
        isCurrent
      );
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [siteOrigin, post, preview, opened, setStatus]);

  // Reload recovery: replay pending operations, then reopen the stored
  // exercise; the session UUID and keys live on the BFF, not here.
  useEffect(() => {
    if (!canPractise || preview || opened || !userIdentity) return;
    const version = loadVersion.current;
    let cancelled = false;
    (async () => {
      try {
        const recovered = await callPractice(
          credentials.current,
          "session",
          {}
        );
        const exerciseId = recovered["exercise_id"];
        if (
          !cancelled &&
          version === loadVersion.current &&
          typeof exerciseId === "string"
        ) {
          await reopen(exerciseId);
        }
      } catch {
        // No session yet is the normal first visit.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canPractise, preview, opened, apiKey, userIdentity, reopen]);

  async function create(
    path: string,
    body: Record<string, unknown>,
    place: StatusPlace
  ) {
    const version = ++loadVersion.current;
    setStatus("Creating…", place);
    setCreating(true);
    try {
      const data = await callPractice(credentials.current, path, body);
      if (version !== loadVersion.current) return;
      const exercise = data as unknown as StrippedExercise;
      setSelection({ generation: state.generation, exercise, attempts: [] });
      setStatus(`Exercise ready: ${exercise.meta.exercise_id ?? "(none)"}`);
      revealExercise();
    } catch (error) {
      if (version === loadVersion.current)
        setStatus(
          `Exercise creation failed: ${(error as BffError).code}`,
          place
        );
    } finally {
      setCreating(false);
    }
  }

  function requestLiveCreate(
    path: string,
    body: Record<string, unknown>,
    trigger: HTMLElement
  ) {
    requestTransition({ kind: "create-live", path, body }, trigger);
  }

  const longErrors = LONG_WRITING_EXERCISES[writingTask].errors;
  const selectedMicroError = longErrors.find(
    (error) => error.errorCode === microErrorCode
  );
  const canCreateLong =
    canPractise &&
    !creating &&
    liveExerciseType === "long_writing" &&
    errorCodes.length >= LONG_WRITING_ERROR_LIMITS.min &&
    errorCodes.length <= LONG_WRITING_ERROR_LIMITS.max;
  const canCreateMicro =
    canPractise &&
    !creating &&
    liveExerciseType !== "long_writing" &&
    selectedMicroError !== undefined;
  const liveTypeLabel =
    liveExerciseType === "long_writing"
      ? "Long Writing"
      : (PREVIEWS.find(({ type }) => type === liveExerciseType)?.label ??
        liveExerciseType);

  // Why live exercises are unavailable, shown beside the disabled buttons.
  const blocked = !hasKey
    ? "Enter an API key above first."
    : !isOpen
      ? `Writing practice is not open for ${demoEnvironmentName(environment)} API keys yet.`
      : !canPractise
        ? "Confirm the Production charges above first."
        : null;
  const createHint =
    blocked ??
    (liveExerciseType === "long_writing" && !creating && !canCreateLong
      ? `Choose ${LONG_WRITING_ERROR_LIMITS.min} to ${LONG_WRITING_ERROR_LIMITS.max} errors above.`
      : null);

  return (
    <div className="aihub">
      <main className="aihub-shell writing-practice-page">
        <nav className="aihub-crumbs-static">
          <Link href="/demo">Demo</Link>
          <span aria-hidden="true">/</span>
          <span>Writing practice</span>
        </nav>
        <h1 className="aihub-title">Writing practice</h1>
        <p className="aihub-sublabel writing-practice-intro">
          Try the IELTS Writing exercises that EduAI creates from a
          learner&apos;s mistakes, in the same iframe you can embed in your own
          site. Start with a sample; no API key is needed.
        </p>
        <div className="writing-practice-layout">
          <section
            className="writing-practice-panel"
            aria-labelledby="wp-exercise-heading"
          >
            <div className="writing-practice-heading">
              <h2
                id="wp-exercise-heading"
                ref={exerciseHeading}
                tabIndex={-1}
                className="aihub-category-name"
              >
                Exercise
              </h2>
              {preview && <span className="aihub-badge">Sample</span>}
              {opened && (
                <span className="aihub-badge" data-status="stable">
                  Live
                </span>
              )}
            </div>
            <PreviewSelector
              available={canPreview}
              preview={preview}
              onSelect={(sample, trigger) =>
                requestTransition(
                  { kind: "select-preview", preview: sample },
                  trigger
                )
              }
            />
            <ConfirmationDialog
              open={pendingTransition !== null}
              onOpenChange={(open) => {
                if (!open) setPendingTransition(null);
              }}
              returnFocusRef={transitionTrigger}
              title={
                pendingTransition?.kind === "create-live"
                  ? "Replace the current exercise with a live exercise?"
                  : "Replace the current exercise with a sample?"
              }
              body="You will lose unsaved answers. You can reopen the saved exercise and its attempts with your API key."
              cancelLabel="Cancel"
              confirmLabel={
                pendingTransition?.kind === "create-live"
                  ? "Create exercise"
                  : "Open sample"
              }
              pendingLabel={
                pendingTransition?.kind === "create-live"
                  ? "Creating…"
                  : "Opening…"
              }
              onConfirm={() => {
                if (pendingTransition) applyTransition(pendingTransition);
              }}
            />
            <StatusLine text={statusAt("exercise")} />
            {!preview && !opened && (
              <p className="writing-practice-empty">
                No exercise is open. Choose a sample above, or create a live
                exercise below.
              </p>
            )}
            {/* The bundle requires the browser's origin in `parent`. */}
            {siteOrigin && canLoadFrame && (
              <iframe
                key={preview ? "preview" : (opened?.generation ?? environment)}
                ref={frame}
                title="Writing practice exercise"
                src={`/app/embed/${frameEnvironment}/writing-micro/v1/index.html?parent=${encodeURIComponent(siteOrigin)}`}
                // Without allow-same-origin the frame's origin is opaque and the
                // exact-origin checks on both sides would refuse every message.
                // Served from this origin the sandbox does not isolate it, so the
                // bundle is trusted like the site's own scripts (ADR-0028).
                sandbox="allow-scripts allow-same-origin"
                className="writing-practice-frame"
                style={{ height: 480 }}
              />
            )}
          </section>

          <section
            className="writing-practice-panel"
            aria-labelledby="wp-live-heading"
          >
            <h2 id="wp-live-heading" className="aihub-category-name">
              Live exercises
            </h2>
            <p className="aihub-sublabel writing-practice-intro">
              Use your API key to create a real exercise. It is saved, so you
              can reopen it later. The iframe never receives the key, answer
              keys or rubrics.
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
                aria-describedby="wp-api-key-hint"
                value={apiKey}
                onChange={(event) => {
                  const key = event.target.value;
                  if (key.trim() === "" && canPreview) {
                    return requestTransition(
                      { kind: "clear-key" },
                      event.currentTarget
                    );
                  }
                  if (opened) setSelection(null);
                  setStatus("");
                  setApiKey(key);
                }}
              />
              <p id="wp-api-key-hint" className="writing-practice-hint">
                The key stays in this tab and is cleared when you reload.{" "}
                <Link href="/docs#thiet-lap">How to get an API key</Link>
              </p>
            </div>
            {hasKey && isOpen && environment === "production" && (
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
                spellCheck={false}
                aria-describedby="wp-user-id-hint"
                value={userIdentity}
                onChange={(event) => {
                  if (opened) setSelection(null);
                  setStatus("");
                  setUserIdentity(event.target.value);
                }}
              />
              <p id="wp-user-id-hint" className="writing-practice-hint">
                The learner these exercises belong to. This random ID is fine
                for a trial; use the same ID to reopen an exercise later.
              </p>
            </div>

            <div className="writing-practice-actions">
              <section
                className="writing-practice-action-card aihub-card"
                aria-labelledby="wp-create-heading"
              >
                <h3 id="wp-create-heading" className="aihub-card-name">
                  Create a live exercise
                </h3>
                <div className="writing-practice-fields">
                  <div className="aihub-fieldset">
                    <label
                      className="aihub-fieldset-label"
                      htmlFor="wp-live-type"
                    >
                      Live exercise type
                    </label>
                    <select
                      id="wp-live-type"
                      className="aihub-select"
                      value={liveExerciseType}
                      onChange={(event) =>
                        setLiveExerciseType(event.target.value as ExerciseType)
                      }
                    >
                      {PREVIEWS.map(({ type, label }) => (
                        <option key={type} value={type}>
                          {type === "long_writing" ? "Long Writing" : label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="aihub-fieldset">
                    <label className="aihub-fieldset-label" htmlFor="wp-task">
                      Writing task
                    </label>
                    <select
                      id="wp-task"
                      className="aihub-select"
                      value={writingTask}
                      onChange={(event) => {
                        const task = event.target.value === "1" ? 1 : 2;
                        setWritingTask(task);
                        setErrorCodes([]);
                        setMicroErrorCode(
                          LONG_WRITING_EXERCISES[task].errors[0]!.errorCode
                        );
                      }}
                    >
                      <option value={1}>Task 1</option>
                      <option value={2}>Task 2</option>
                    </select>
                  </div>
                  {liveExerciseType === "long_writing" ? (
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
                  ) : (
                    <div className="aihub-fieldset">
                      <label
                        className="aihub-fieldset-label"
                        htmlFor="wp-error"
                      >
                        Error pattern
                      </label>
                      <select
                        id="wp-error"
                        className="aihub-select"
                        value={selectedMicroError?.errorCode ?? ""}
                        onChange={(event) =>
                          setMicroErrorCode(event.target.value)
                        }
                      >
                        {longErrors.map((error) => (
                          <option key={error.errorCode} value={error.errorCode}>
                            {error.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="aihub-btn aihub-btn--accent writing-practice-create"
                  aria-describedby={createHint ? "wp-create-hint" : undefined}
                  disabled={
                    liveExerciseType === "long_writing"
                      ? !canCreateLong
                      : !canCreateMicro
                  }
                  onClick={(event) =>
                    liveExerciseType === "long_writing"
                      ? requestLiveCreate(
                          "long-writing-exercises",
                          { writingTask, errorCodes },
                          event.currentTarget
                        )
                      : selectedMicroError &&
                        requestLiveCreate(
                          "micro-exercises",
                          {
                            exerciseType: liveExerciseType,
                            writingTask,
                            errorCode: selectedMicroError.errorCode,
                          },
                          event.currentTarget
                        )
                  }
                >
                  Create {liveTypeLabel} exercise
                </button>
                {createHint && (
                  <p id="wp-create-hint" className="writing-practice-hint">
                    {createHint}
                  </p>
                )}
                <StatusLine text={statusAt("create")} />
              </section>

              <details className="writing-practice-action-card writing-practice-open">
                <summary className="aihub-card-name">
                  Open a practice session or saved exercise
                </summary>
                {blocked && <p className="writing-practice-hint">{blocked}</p>}
                <div className="writing-practice-open-groups">
                  <section
                    className="writing-practice-open-group"
                    aria-labelledby="wp-session-heading"
                  >
                    <h4
                      id="wp-session-heading"
                      className="aihub-category-name writing-practice-action-subheading"
                    >
                      Practice session
                    </h4>
                    <p className="writing-practice-hint">
                      A session is a numbered series of exercises on one topic.
                      Enter a number to create that exercise, or to reopen it if
                      you already have it.
                    </p>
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
                          create(
                            "exercises",
                            {
                              exerciseIndex,
                              topic: "Environment",
                              writingTask: 2,
                              criterion: "coherence_cohesion",
                              errorCode: "CC03",
                            },
                            "open"
                          )
                        }
                      >
                        Create or reopen
                      </button>
                    </div>
                  </section>

                  <section
                    className="writing-practice-open-group"
                    aria-labelledby="wp-saved-heading"
                  >
                    <h4
                      id="wp-saved-heading"
                      className="aihub-category-name writing-practice-action-subheading"
                    >
                      Saved exercise
                    </h4>
                    <p className="writing-practice-hint">
                      Paste the exercise ID shown when the exercise was created.
                    </p>
                    <label className="aihub-fieldset-label" htmlFor="wp-reopen">
                      Exercise ID
                    </label>
                    <div className="writing-practice-row">
                      <input
                        id="wp-reopen"
                        className="aihub-select"
                        value={reopenId}
                        onChange={(event) =>
                          setReopenId(event.target.value.trim())
                        }
                      />
                      <button
                        type="button"
                        className="aihub-btn aihub-btn--ghost"
                        disabled={!canPractise || creating || reopenId === ""}
                        onClick={() => reopen(reopenId, true)}
                      >
                        Reopen by ID
                      </button>
                    </div>
                  </section>
                </div>
                <StatusLine text={statusAt("open")} />
              </details>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
