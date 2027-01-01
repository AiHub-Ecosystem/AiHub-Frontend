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
import { isDemoUserIdentity } from "@/lib/demo-identity";
import {
  errorPayload,
  frameForEvent,
  parseFrameMessage,
  reply,
  type FrameSource,
} from "@/lib/writing-practice-relay";

import { useDemoSession } from "../demo-session";
import { practiceErrorText } from "./practice-errors";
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

/** Everything that closes the open exercise, and with it unsaved answers. */
type LeaveExerciseTransition =
  | { readonly kind: "select-preview"; readonly preview: Preview }
  | { readonly kind: "set-key"; readonly apiKey: string }
  | { readonly kind: "set-user"; readonly userIdentity: string }
  | { readonly kind: "reopen"; readonly exerciseId: string }
  | {
      readonly kind: "create";
      readonly path: string;
      readonly body: Record<string, unknown>;
      readonly place: StatusPlace;
    };

const LEAVE_TEXT: Record<
  LeaveExerciseTransition["kind"],
  { readonly title: string; readonly confirm: string }
> = {
  "select-preview": {
    title: "Thay bài đang mở bằng bài mẫu?",
    confirm: "Mở bài mẫu",
  },
  "set-key": {
    title: "Đóng bài đang mở để đổi mã API?",
    confirm: "Đổi mã API",
  },
  "set-user": {
    title: "Đóng bài đang mở để đổi mã người dùng?",
    confirm: "Đổi mã người dùng",
  },
  reopen: { title: "Thay bài đang mở bằng bài đã lưu?", confirm: "Mở bài" },
  create: { title: "Thay bài đang mở bằng bài khác?", confirm: "Tạo bài" },
};

/** The demo's practice session is one fixed plan. */
const PRACTICE_SESSION = {
  topic: "Environment",
  writingTask: 2,
  criterion: "coherence_cohesion",
  errorCode: "CC03",
} as const;
const PRACTICE_SESSION_ERROR = LONG_WRITING_EXERCISES[
  PRACTICE_SESSION.writingTask
].errors.find(({ errorCode }) => errorCode === PRACTICE_SESSION.errorCode)!;

/** Long enough that typing a key does not ask for its session at every letter. */
const RECOVERY_DELAY_MS = 400;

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
  }).catch((): never => {
    const failure: BffError = { code: "NETWORK_ERROR", retryable: true };
    throw failure;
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

function liveExerciseLabel(type: string): string {
  return type === "long_writing"
    ? "Viết dài"
    : (PREVIEWS.find((sample) => sample.type === type)?.label ?? type);
}

function StatusLine({ text }: { readonly text: string }) {
  return (
    <p role="status" className="aihub-callout writing-practice-status">
      {text}
    </p>
  );
}

const FRAME_START_HEIGHT = 480;

/** A long exercise scrolls inside its frame, which shares this origin. */
function scrollFrameToTop(element: HTMLIFrameElement | null) {
  element?.contentWindow?.scrollTo(0, 0);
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
  // A chosen sample stays local even when the visitor enters a Production key.
  const chosenPreview = selection && "type" in selection ? selection : null;
  const opened =
    selection &&
    "exercise" in selection &&
    selection.generation === state.generation &&
    canPractise
      ? selection
      : null;
  // Entering a key keeps the sample until a live exercise replaces it.
  const preview = chosenPreview ?? (canPreview && !opened ? PREVIEWS[0] : null);
  const [pendingTransition, setPendingTransition] =
    useState<LeaveExerciseTransition | null>(null);
  const transitionTrigger = useRef<HTMLElement>(null);
  const frameEnvironment = preview ? "sandbox" : environment;
  // The Declared User ID is not a credential: it survives a reload in this
  // tab so the reopened exercise is the same learner's, and a new tab gets a
  // new one. The API key stays memory-only (ADR-0018).
  const [userIdentity, setUserIdentity] = useState(() =>
    typeof window === "undefined"
      ? ""
      : (window.sessionStorage.getItem("writing-practice-identity") ??
        window.crypto.randomUUID())
  );
  const [exerciseIndex, setExerciseIndex] = useState("1");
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
    // The frame never reports less than its own height, so reset it first.
    resizeFrame(frame.current, { height: FRAME_START_HEIGHT });
    scrollFrameToTop(frame.current);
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
    switch (transition.kind) {
      case "select-preview":
        return setSelection(transition.preview);
      case "set-key":
        if (opened) setSelection(null);
        return setApiKey(transition.apiKey);
      case "set-user":
        if (opened) setSelection(null);
        return setUserIdentity(transition.userIdentity);
      // The open exercise stays until its replacement exists.
      case "reopen":
        return void reopen(transition.exerciseId, true);
      case "create":
        return void create(transition.path, transition.body, transition.place);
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
      if (requested) setStatus("Đang mở bài…", "open");
      const data = await callPractice(
        credentials.current,
        `exercises/${exerciseId}`
      ).catch((error: BffError) => {
        if (version === loadVersion.current)
          setStatus(
            `Không mở lại được bài: ${practiceErrorText(error)}`,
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
          ? `Đã mở lại bài ${exerciseId} (${attempts.length} lượt làm).`
          : `Đã mở lại bài ${exerciseId}.`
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
        // The attempt result shows above the first question.
        if (!isGrade) scrollFrameToTop(frame.current);
        setStatus(isGrade ? "Đã chấm điểm." : "Đã lưu lượt làm bài.");
      } catch (error) {
        if (!isCurrent()) return;
        const failure = error as BffError;
        post("error", errorPayload(failure), messageId);
        setStatus(`Không thành công: ${practiceErrorText(failure)}`);
      }
    }

    function replyPreview(type: PracticeRequestType, messageId: string) {
      const isGrade = type === "grade.request";
      post(
        isGrade ? "grade.result" : "attempt.submit.result",
        isGrade ? MOCK_GRADE : MOCK_SUBMISSION,
        messageId
      );
      if (!isGrade) scrollFrameToTop(frame.current);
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
  const canRecover =
    canPractise &&
    !chosenPreview &&
    !opened &&
    isDemoUserIdentity(userIdentity);
  useEffect(() => {
    if (!canRecover) return;
    const version = loadVersion.current;
    let cancelled = false;
    // A create that already started owns the session's pending operations.
    const isCurrent = () => !cancelled && version === loadVersion.current;
    const timer = setTimeout(async () => {
      if (!isCurrent()) return;
      try {
        const recovered = await callPractice(
          credentials.current,
          "session",
          {}
        );
        const exerciseId = recovered["exercise_id"];
        if (isCurrent() && typeof exerciseId === "string") {
          await reopen(exerciseId);
        }
      } catch {
        // No session yet is the normal first visit.
      }
    }, RECOVERY_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [canRecover, apiKey, userIdentity, reopen]);

  async function create(
    path: string,
    body: Record<string, unknown>,
    place: StatusPlace
  ) {
    const version = ++loadVersion.current;
    setStatus("Đang tạo bài…", place);
    setCreating(true);
    try {
      const data = await callPractice(credentials.current, path, body);
      if (version !== loadVersion.current) return;
      const exercise = data as unknown as StrippedExercise;
      setSelection({ generation: state.generation, exercise, attempts: [] });
      setStatus(
        `Bài đã sẵn sàng. Mã bài tập: ${exercise.meta.exercise_id ?? "(không có)"}`
      );
      revealExercise();
    } catch (error) {
      if (version === loadVersion.current)
        setStatus(
          `Không tạo được bài: ${practiceErrorText(error as BffError)}`,
          place
        );
    } finally {
      setCreating(false);
    }
  }

  const longErrors = LONG_WRITING_EXERCISES[writingTask].errors;
  const selectedMicroError = longErrors.find(
    (error) => error.errorCode === microErrorCode
  );
  const liveTypeLabel = liveExerciseLabel(liveExerciseType);

  // Why live exercises are unavailable, shown beside the disabled buttons.
  const blocked = !hasKey
    ? "Hãy nhập mã API ở trên trước."
    : !isOpen
      ? `Phần luyện tập Writing chưa mở cho mã API ${demoEnvironmentName(environment)}.`
      : !canPractise
        ? "Hãy xác nhận chi phí Production ở trên trước."
        : !isDemoUserIdentity(userIdentity)
          ? "Hãy nhập mã người dùng ở trên: viết liền, không dấu."
          : null;
  const canCreate = blocked === null && !creating;
  const canCreateLong =
    canCreate &&
    liveExerciseType === "long_writing" &&
    errorCodes.length >= LONG_WRITING_ERROR_LIMITS.min &&
    errorCodes.length <= LONG_WRITING_ERROR_LIMITS.max;
  const canCreateMicro =
    canCreate &&
    liveExerciseType !== "long_writing" &&
    selectedMicroError !== undefined;
  const createHint =
    blocked ??
    (liveExerciseType === "long_writing" && !creating && !canCreateLong
      ? `Hãy chọn từ ${LONG_WRITING_ERROR_LIMITS.min} đến ${LONG_WRITING_ERROR_LIMITS.max} lỗi ở trên.`
      : "Bài mới sẽ mở trong khung Bài tập ở đầu trang.");

  return (
    <div className="aihub">
      <main className="aihub-shell writing-practice-page">
        <nav className="aihub-crumbs-static">
          <Link href="/demo">Demo</Link>
          <span aria-hidden="true">/</span>
          <span>Luyện tập Writing</span>
        </nav>
        <h1 className="aihub-title">Luyện tập IELTS Writing</h1>
        <p className="aihub-sublabel writing-practice-intro">
          Làm thử các bài luyện IELTS Writing mà EduAI tạo từ lỗi sai của học
          viên, trong chính iframe bạn có thể nhúng vào trang của mình. Hãy bắt
          đầu với bài mẫu, không cần mã API.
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
                Bài tập
              </h2>
              {preview && <span className="aihub-badge">Bài mẫu</span>}
              {opened && (
                <span className="aihub-badge" data-status="stable">
                  Bài thật
                </span>
              )}
              {opened?.exercise.meta.type && (
                <span className="writing-practice-hint">
                  {liveExerciseLabel(opened.exercise.meta.type)}
                </span>
              )}
            </div>
            <PreviewSelector
              available={canPreview}
              disabled={creating}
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
                pendingTransition
                  ? LEAVE_TEXT[pendingTransition.kind].title
                  : ""
              }
              body="Câu trả lời chưa nộp sẽ mất. Bài đã lưu vẫn mở lại được bằng mã API và mã người dùng đang dùng."
              cancelLabel="Hủy"
              confirmLabel={
                pendingTransition
                  ? LEAVE_TEXT[pendingTransition.kind].confirm
                  : ""
              }
              pendingLabel="Đang xử lý…"
              onConfirm={() => {
                if (pendingTransition) applyTransition(pendingTransition);
              }}
            />
            <StatusLine text={statusAt("exercise")} />
            {!preview && !opened && (
              <p className="writing-practice-empty">
                Chưa mở bài nào. Hãy tạo bài thật ở dưới.
              </p>
            )}
            {/* The bundle requires the browser's origin in `parent`. */}
            {siteOrigin && (preview || opened) && (
              <iframe
                key={preview ? "preview" : opened?.generation}
                ref={frame}
                title="Bài luyện tập Writing"
                src={`/app/embed/${frameEnvironment}/writing-micro/v1/index.html?parent=${encodeURIComponent(siteOrigin)}`}
                // Without allow-same-origin the frame's origin is opaque and the
                // exact-origin checks on both sides would refuse every message.
                // Served from this origin the sandbox does not isolate it, so the
                // bundle is trusted like the site's own scripts (ADR-0028).
                sandbox="allow-scripts allow-same-origin"
                className="writing-practice-frame"
                style={{ height: FRAME_START_HEIGHT }}
              />
            )}
          </section>

          <section
            className="writing-practice-panel"
            aria-labelledby="wp-live-heading"
          >
            <h2 id="wp-live-heading" className="aihub-category-name">
              Bài tập thật
            </h2>
            <p className="aihub-sublabel writing-practice-intro">
              Dùng mã API của bạn để tạo bài thật. Bài được lưu nên bạn có thể
              mở lại sau. Iframe không bao giờ nhận mã API, đáp án hay tiêu chí
              chấm.
            </p>
            <div className="aihub-fieldset">
              <label className="aihub-fieldset-label" htmlFor="wp-api-key">
                Mã API
              </label>
              <input
                id="wp-api-key"
                className="aihub-select"
                type="password"
                autoComplete="off"
                aria-describedby="wp-api-key-hint"
                value={apiKey}
                disabled={creating}
                onChange={({ currentTarget }) =>
                  requestTransition(
                    { kind: "set-key", apiKey: currentTarget.value },
                    currentTarget
                  )
                }
              />
              <p id="wp-api-key-hint" className="writing-practice-hint">
                Mã chỉ nằm trong tab này và sẽ bị xóa khi bạn tải lại trang.{" "}
                <Link href="/docs#thiet-lap">Cách lấy mã API</Link>
              </p>
            </div>
            {hasKey && isOpen && environment === "production" && (
              <div className="aihub-callout writing-practice-billing">
                <p>
                  Đây là mã API Production. Việc tạo và chấm bài có thể phát
                  sinh chi phí cho tổ chức của bạn.
                </p>
                <label className="aihub-check">
                  <input
                    type="checkbox"
                    checked={state.productionAcknowledged}
                    disabled={state.productionAcknowledged}
                    onChange={acknowledgeProduction}
                  />
                  Tôi hiểu các yêu cầu này có thể phát sinh chi phí.
                </label>
              </div>
            )}
            <div className="aihub-fieldset">
              <label className="aihub-fieldset-label" htmlFor="wp-user-id">
                Mã người dùng (Declared User ID)
              </label>
              <input
                id="wp-user-id"
                className="aihub-select"
                spellCheck={false}
                aria-describedby="wp-user-id-hint"
                value={userIdentity}
                disabled={creating}
                onChange={({ currentTarget }) =>
                  requestTransition(
                    { kind: "set-user", userIdentity: currentTarget.value },
                    currentTarget
                  )
                }
              />
              <p id="wp-user-id-hint" className="writing-practice-hint">
                Cho biết bài tập thuộc về học viên nào. Bạn có thể dùng mã ngẫu
                nhiên này để chạy thử; hãy giữ nguyên mã nếu muốn mở lại bài sau
                này.
              </p>
            </div>

            <div className="writing-practice-actions">
              <section
                className="writing-practice-action-card aihub-card"
                aria-labelledby="wp-create-heading"
              >
                <h3 id="wp-create-heading" className="aihub-card-name">
                  Tạo bài thật
                </h3>
                <div className="writing-practice-fields">
                  <div className="aihub-fieldset">
                    <label
                      className="aihub-fieldset-label"
                      htmlFor="wp-live-type"
                    >
                      Dạng bài cần tạo
                    </label>
                    <select
                      id="wp-live-type"
                      className="aihub-select"
                      value={liveExerciseType}
                      onChange={(event) =>
                        setLiveExerciseType(event.target.value as ExerciseType)
                      }
                    >
                      {PREVIEWS.map(({ type }) => (
                        <option key={type} value={type}>
                          {liveExerciseLabel(type)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="aihub-fieldset">
                    <label className="aihub-fieldset-label" htmlFor="wp-task">
                      Task Writing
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
                        Các lỗi cần luyện{" "}
                        <span className="aihub-fieldset-hint">
                          (chọn từ {LONG_WRITING_ERROR_LIMITS.min} đến{" "}
                          {LONG_WRITING_ERROR_LIMITS.max} lỗi)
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
                        Lỗi cần luyện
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
                  aria-describedby="wp-create-hint"
                  disabled={
                    liveExerciseType === "long_writing"
                      ? !canCreateLong
                      : !canCreateMicro
                  }
                  onClick={({ currentTarget }) =>
                    requestTransition(
                      {
                        kind: "create",
                        place: "create",
                        ...(liveExerciseType === "long_writing"
                          ? {
                              path: "long-writing-exercises",
                              body: { writingTask, errorCodes },
                            }
                          : {
                              path: "micro-exercises",
                              body: {
                                exerciseType: liveExerciseType,
                                writingTask,
                                errorCode: microErrorCode,
                              },
                            }),
                      },
                      currentTarget
                    )
                  }
                >
                  Tạo bài “{liveTypeLabel}”
                </button>
                <p id="wp-create-hint" className="writing-practice-hint">
                  {createHint}
                </p>
                <StatusLine text={statusAt("create")} />
              </section>

              <details className="writing-practice-action-card writing-practice-open">
                <summary className="aihub-card-name">
                  Mở phiên luyện tập hoặc bài đã lưu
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
                      Phiên luyện tập
                    </h4>
                    <p className="writing-practice-hint">
                      Một phiên gồm nhiều bài được đánh số. Nhập số từ 1 trở lên
                      để tạo bài đó, hoặc mở lại nếu bạn đã có. Phiên này luôn
                      dùng Task {PRACTICE_SESSION.writingTask}, chủ đề{" "}
                      {PRACTICE_SESSION.topic} và lỗi “
                      {PRACTICE_SESSION_ERROR.label}”, không theo các lựa chọn ở
                      phần Tạo bài thật.
                    </p>
                    <label className="aihub-fieldset-label" htmlFor="wp-index">
                      Số thứ tự bài
                    </label>
                    <div className="writing-practice-row">
                      <input
                        id="wp-index"
                        className="aihub-select"
                        type="number"
                        min={1}
                        value={exerciseIndex}
                        onChange={(event) =>
                          setExerciseIndex(event.target.value)
                        }
                      />
                      <button
                        type="button"
                        className="aihub-btn aihub-btn--ghost"
                        disabled={
                          !canCreate || !/^[1-9]\d{0,8}$/.test(exerciseIndex)
                        }
                        onClick={({ currentTarget }) =>
                          requestTransition(
                            {
                              kind: "create",
                              place: "open",
                              path: "exercises",
                              body: {
                                exerciseIndex: Number(exerciseIndex),
                                ...PRACTICE_SESSION,
                              },
                            },
                            currentTarget
                          )
                        }
                      >
                        Tạo hoặc mở lại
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
                      Bài đã lưu
                    </h4>
                    <p className="writing-practice-hint">
                      Dán mã bài tập đã hiện ra khi tạo bài.
                    </p>
                    <label className="aihub-fieldset-label" htmlFor="wp-reopen">
                      Mã bài tập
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
                        disabled={!canCreate || reopenId === ""}
                        onClick={({ currentTarget }) =>
                          requestTransition(
                            { kind: "reopen", exerciseId: reopenId },
                            currentTarget
                          )
                        }
                      >
                        Mở lại theo mã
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
