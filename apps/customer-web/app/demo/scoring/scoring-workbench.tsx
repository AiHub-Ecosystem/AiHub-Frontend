"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MOCK_WRITING_RESULTS } from "@/data/demo-grading-fixtures";
import { WRITING_DEMO_PROMPTS } from "@/data/writing-demo-prompts";
import {
  isWritingGradingEnvelope,
  parseWritingV2Report,
  type WritingReport,
} from "@/data/scoring-response";
import {
  isFetchableImageUrl,
  WRITING_TASK1_CHART_TYPES,
} from "@/data/writing-task1-request";
import {
  demoEnvironmentHintFromApiKey,
  demoEnvironmentHost,
  demoEnvironmentName,
  demoEnvironmentRequiresSelection,
} from "@/lib/demo-environments";
import { buildDemoExports } from "@/lib/demo-export";
import { isEndUserId } from "@/lib/end-user-id";
import { isDemoIdentityMode, isDemoUserIdentity } from "@/lib/demo-identity";
import {
  readWritingTrialGrant,
  type WritingTrialGrant,
  WRITING_TRIAL_PATH,
  WRITING_VERSION_HEADER,
} from "@/lib/writing-trial";
import {
  subscribeToDemoVisitReset,
  useDemoSession,
  type DemoScope,
} from "@/app/demo/demo-session";
import { sandboxAllowanceFrom } from "@/app/demo/demo-session-state";
import {
  DEMO_STEPS,
  DemoWorkbench,
  DemoUserIdentityField,
  MockDemoUserIdentityField,
  type DemoStep,
} from "@/app/demo/demo-workbench";
import {
  CLIENT_BUDGET_SECONDS,
  errorFromPayload,
  SAMPLE_DRAFT,
} from "./scoring-client";
import type { Draft, PublicError } from "./scoring-client";
import { ChartImageUpload } from "./chart-image-upload";
import { criterionLabel, GradeReport } from "./scoring-report";

const SCOPE: DemoScope = "writing.grade";
const TASKS = [1, 2] as const;
const TRIAL_EXPIRED = "Mã API dùng thử đã hết hạn hoặc không còn hiệu lực.";
const TRIAL_QUOTA = "Dùng thử Writing đã hết lượt chấm.";
const TRIAL_PAUSED = "Dùng thử Writing đang tạm dừng.";
const TRIAL_UNAVAILABLE =
  "Hiện chưa thể cấp mã API dùng thử. Bạn có thể xem bài mẫu hoặc dùng mã API của mình.";
const CHART_TYPE_LABELS: Record<
  (typeof WRITING_TASK1_CHART_TYPES)[number],
  string
> = {
  "Bar Chart": "Biểu đồ cột",
  "Line Graph": "Biểu đồ đường",
  "Pie Chart": "Biểu đồ tròn",
  Table: "Bảng số liệu",
  Map: "Bản đồ",
  "Process Diagram": "Sơ đồ quy trình",
  "Multiple Graphs": "Nhiều biểu đồ",
};
type GradeResult = {
  task: 1 | 2;
  essay: string;
  envelope: WritingReport;
  mode: "mock" | "live";
};
type HttpTrace = {
  status: number;
  contentType: string | null;
  cacheControl: string | null;
};
function pretty(value: unknown) {
  return JSON.stringify(value, null, 2);
}

function httpTrace(response: Response): HttpTrace {
  return {
    status: response.status,
    contentType: response.headers.get("content-type"),
    cacheControl: response.headers.get("cache-control"),
  };
}

function httpSummary(trace: HttpTrace | null) {
  return trace
    ? `HTTP ${trace.status}\nContent-Type: ${trace.contentType ?? "(not returned)"}\nCache-Control: ${trace.cacheControl ?? "(not returned)"}`
    : "Chưa nhận được thông tin phản hồi.";
}

const SCORING_FLOW_STAGES = [
  {
    title: "Học viên bấm Nộp bài; ứng dụng gửi đề và bài làm",
    detail:
      "Ứng dụng gửi đề và bài làm đến hệ thống của bạn. Task 1 có loại biểu đồ và ảnh; Task 2 có chủ đề. Mã API được giữ an toàn tại đó.",
    direction: "right",
  },
  {
    title: "Hệ thống của bạn gửi bài lên AIHUB để chấm",
    detail:
      "Hệ thống của bạn bổ sung thông tin cần thiết rồi chuyển bài đến AIHUB. Mỗi bài được xử lý riêng để tránh gửi trùng.",
    direction: "right",
  },
  {
    title: "Chấm theo 4 tiêu chí",
    detail:
      "Task 1 được chấm mức độ hoàn thành đề; Task 2 được chấm mức độ trả lời đúng yêu cầu. Cả hai cùng được chấm về mạch lạc, từ vựng và ngữ pháp.",
    direction: "none",
  },
  {
    title: "Gửi điểm và nhận xét",
    detail:
      "Kết quả gồm điểm tổng thể, điểm từng tiêu chí và những câu cần góp ý trong bài.",
    direction: "left",
  },
  {
    title: "Hệ thống của bạn gửi kết quả lại ứng dụng",
    detail:
      "Ứng dụng hiển thị điểm và gắn nhận xét vào đúng câu trong bài viết.",
    direction: "left",
  },
] as const;

function ScoringFlowOverview() {
  const [flowStep, setFlowStep] = useState(0);
  const [hoveredStep, setHoveredStep] = useState<number | null>(null);
  const [previewTask, setPreviewTask] = useState<1 | 2>(1);
  const previewDraft = SAMPLE_DRAFT[previewTask];

  useEffect(() => {
    if (flowStep < 1 || flowStep > SCORING_FLOW_STAGES.length) return;
    const timer = window.setTimeout(
      () => setFlowStep((current) => current + 1),
      1100
    );
    return () => window.clearTimeout(timer);
  }, [flowStep]);

  const activeStep =
    hoveredStep ?? (flowStep <= SCORING_FLOW_STAGES.length ? flowStep : 0);
  const explanation = activeStep
    ? {
        tag: `Bước ${activeStep}`,
        text: SCORING_FLOW_STAGES[activeStep - 1].detail,
      }
    : flowStep > SCORING_FLOW_STAGES.length
      ? {
          tag: "Xong",
          text: "Đó là toàn bộ các bước. Kéo xuống phần thực hành Writing để thử Task 1 hoặc Task 2 và xem kết quả.",
        }
      : {
          tag: "Gợi ý",
          text: "Phần minh họa này không gửi bài đi chấm. Bấm “Nộp bài” để xem các bước, hoặc chọn từng chặng để đọc giải thích.",
        };
  const running = flowStep > 0 && flowStep <= SCORING_FLOW_STAGES.length;

  return (
    <div className="scoring-overview">
      <section aria-labelledby="scoring-overview-title">
        <div className="scoring-overview-heading">
          <span className="scoring-overview-badge">TRƯỚC TIÊN</span>
          <h2 id="scoring-overview-title">
            Các bước chấm IELTS Writing (Task 1 &amp; Task 2)
          </h2>
          <span>Tổng quan trước khi thực hành</span>
        </div>

        <div className="scoring-overview-card">
          <article
            className={
              previewTask === 2
                ? "scoring-app-preview scoring-app-preview--compact"
                : "scoring-app-preview"
            }
            aria-label="Màn hình nộp bài mẫu"
          >
            <div className="scoring-browser-bar">
              <span className="scoring-browser-dots" aria-hidden="true">
                <i /> <i /> <i />
              </span>
              <span className="scoring-overview-mono">
                app-cua-ban.com/writing/task{previewTask}
              </span>
            </div>
            <div className="scoring-app-content">
              <p className="scoring-task-label">
                IELTS WRITING · TASK {previewTask}
              </p>
              <div
                aria-label="Chọn Task Writing minh họa"
                className="demo-inline-actions"
                role="group"
              >
                {([1, 2] as const).map((value) => (
                  <button
                    aria-pressed={previewTask === value}
                    className={`demo-btn-secondary ${previewTask === value ? "active" : ""}`}
                    key={value}
                    onClick={() => setPreviewTask(value)}
                    type="button"
                  >
                    Task {value}
                  </button>
                ))}
              </div>
              <p className="scoring-task-prompt">{previewDraft.question}</p>
              {previewTask === 1 ? (
                <div
                  aria-label="Ảnh biểu đồ đề bài (placeholder)"
                  className="scoring-chart-preview"
                  role="img"
                >
                  <span className="scoring-chart-label scoring-overview-mono">
                    [Ảnh biểu đồ mẫu]
                  </span>
                  {[0, 1, 2].map((group) => (
                    <span
                      className="scoring-chart-bars"
                      aria-hidden="true"
                      key={group}
                    >
                      <i />
                      <i />
                      <i />
                    </span>
                  ))}
                </div>
              ) : (
                <div className="scoring-topic-preview">
                  <span className="scoring-topic-label scoring-overview-mono">
                    [Chủ đề]
                  </span>
                  <span className="scoring-topic-value">
                    {previewDraft.topic}
                  </span>
                </div>
              )}
              <div className="scoring-essay-preview">
                {previewDraft.essay.slice(0, 170).trimEnd()}…
              </div>
              <div className="scoring-submit-row">
                <span>Chọn để xem các bước</span>
                <button
                  className="scoring-overview-submit"
                  disabled={running}
                  onClick={() => {
                    setHoveredStep(null);
                    setFlowStep(
                      window.matchMedia("(prefers-reduced-motion: reduce)")
                        .matches
                        ? SCORING_FLOW_STAGES.length + 1
                        : 1
                    );
                  }}
                  type="button"
                >
                  {running
                    ? "Đang chạy…"
                    : flowStep > SCORING_FLOW_STAGES.length
                      ? "Chạy lại"
                      : "Nộp bài"}
                </button>
              </div>
            </div>
          </article>

          <div className="scoring-sequence" aria-label="Luồng xử lý bài chấm">
            <div className="scoring-lanes" aria-hidden="true">
              <div>
                <strong>Ứng dụng của bạn</strong>
                <span>học viên nộp bài</span>
              </div>
              <div>
                <strong>Hệ thống của bạn</strong>
                <span>giữ mã API</span>
              </div>
              <div>
                <strong>AIHub</strong>
                <span>chấm IELTS Writing</span>
              </div>
            </div>
            <div className="scoring-sequence-grid">
              {SCORING_FLOW_STAGES.map((item, index) => {
                const number = index + 1;
                const active = activeStep === number;
                const pending =
                  hoveredStep === null && running && number > flowStep;
                return (
                  <div
                    className={`scoring-flow-step scoring-flow-step--${number}`}
                    key={item.title}
                    onMouseEnter={() => setHoveredStep(number)}
                    onMouseLeave={() => setHoveredStep(null)}
                  >
                    <button
                      aria-current={active ? "step" : undefined}
                      aria-describedby="scoring-flow-explanation"
                      className="scoring-flow-step-button"
                      data-active={active || undefined}
                      data-pending={pending || undefined}
                      onFocus={() => setHoveredStep(number)}
                      onBlur={() => setHoveredStep(null)}
                      onClick={() => setHoveredStep(number)}
                      type="button"
                    >
                      <strong>{number}</strong>
                      {item.title}
                      {number === 3 && <small>4 tiêu chí · Task 1 / 2</small>}
                      {number === 2 && (
                        <small>Mã truy cập và thông tin cần thiết</small>
                      )}
                    </button>
                    {item.direction !== "none" && (
                      <span
                        aria-hidden="true"
                        className={`scoring-flow-arrow scoring-flow-arrow--${item.direction}`}
                      />
                    )}
                  </div>
                );
              })}
              <div
                className={`scoring-flow-result${flowStep >= 5 && hoveredStep === null ? " is-active" : flowStep > 0 && flowStep < 5 && hoveredStep === null ? " is-pending" : ""}`}
              >
                Hiển thị điểm và nhận xét trong bài
              </div>
            </div>
            <p
              className="scoring-flow-explanation"
              id="scoring-flow-explanation"
              aria-live="polite"
            >
              <span className="scoring-overview-badge">{explanation.tag}</span>
              <span>{explanation.text}</span>
            </p>
          </div>
        </div>
      </section>
      <section
        className="scoring-after-overview"
        aria-labelledby="scoring-demo-title"
      >
        <p className="demo-flow-eyebrow">SAU ĐÓ</p>
        <h2 id="scoring-demo-title">Thử chấm Writing Task 1 hoặc Task 2</h2>
      </section>
    </div>
  );
}

export default function ScoringWorkbench() {
  const {
    state,
    grading,
    beginGrading,
    endGrading,
    setApiKey,
    setEnvironment,
    selectionGeneration,
    isSelectionCurrent,
    isScopeValidated,
    markScopeValidated,
    clearScopeValidation,
    requiresProductionAcknowledgement,
    acknowledgeProduction,
    prepareMockUserIdentity,
    userIdentity,
    userIdentityExpiresAt,
    setUserIdentity,
    isUserIdentityExpired,
    setUserIdentityMode,
  } = useDemoSession();
  const apiKey = state.apiKey;
  const [trial, setTrial] = useState<
    (WritingTrialGrant & { generation: number }) | null
  >(null);
  const [requestingTrial, setRequestingTrial] = useState(false);
  const [trialProblem, setTrialProblem] = useState<string | null>(null);
  const [copiedTrialCurl, setCopiedTrialCurl] = useState(false);
  const environment = trial ? "sandbox" : state.environment;
  const [task, setTask] = useState<1 | 2>(1);
  const [drafts, setDrafts] = useState<Record<1 | 2, Draft>>(SAMPLE_DRAFT);
  const [mockPromptIndexes, setMockPromptIndexes] = useState<
    Record<1 | 2, number>
  >({
    1: 0,
    2: 0,
  });
  const [step, setStep] = useState<DemoStep>(1);
  const [skipMock, setSkipMock] = useState(false);
  const [checkingKey, setCheckingKey] = useState(false);
  const [keyCheckResponse, setKeyCheckResponse] = useState<unknown>(null);
  const [keyCheckTrace, setKeyCheckTrace] = useState<HttpTrace | null>(null);
  const [keyError, setKeyError] = useState<PublicError | null>(null);
  const [gradeStatus, setGradeStatus] = useState<"idle" | "submitting">("idle");
  const [gradeError, setGradeError] = useState<PublicError | null>(null);
  const [gradeResponse, setGradeResponse] = useState<unknown>(null);
  const [gradeTrace, setGradeTrace] = useState<HttpTrace | null>(null);
  const [, setGradeAttempted] = useState(false);
  const [chartUploadBusy, setChartUploadBusy] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [result, setResult] = useState<GradeResult | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef(0);

  const draft = drafts[task];
  const setDraft = (patch: Partial<Draft>) => {
    setCopiedTrialCurl(false);
    setIdempotencyKey(globalThis.crypto.randomUUID());
    setDrafts((current) => ({
      ...current,
      [task]: { ...current[task], ...patch },
    }));
    setGradeError(null);
    setGradeResponse(null);
    setGradeTrace(null);
    setGradeAttempted(false);
    setResult(null);
  };
  const liveReady =
    Boolean(trial) ||
    (apiKey.trim().length > 0 &&
      isScopeValidated(SCOPE) &&
      state.userIdentityMode !== null &&
      !skipMock);
  const userIdentityValid =
    state.userIdentityMode === "signed_assertion"
      ? isDemoUserIdentity(userIdentity) && !isUserIdentityExpired()
      : state.userIdentityMode === "declared_id" && isEndUserId(userIdentity);
  const identityTraceValue =
    trial?.user_id ??
    (state.userIdentityMode === "signed_assertion"
      ? "<redacted signed user assertion>"
      : userIdentityValid
        ? userIdentity
        : "<your end-user id>");
  const handleUserIdentityChange = (value: string) => {
    setUserIdentity(value);
    setIdempotencyKey(globalThis.crypto.randomUUID());
    setGradeError(null);
    setGradeResponse(null);
    setGradeTrace(null);
    setGradeAttempted(false);
    setResult(null);
  };
  const mode = liveReady ? "live" : "mock";
  const activeDraft = useMemo(
    () =>
      liveReady
        ? draft
        : {
            ...SAMPLE_DRAFT[task],
            question:
              WRITING_DEMO_PROMPTS[task][mockPromptIndexes[task]] ??
              WRITING_DEMO_PROMPTS[task][0],
          },
    [draft, liveReady, mockPromptIndexes, task]
  );
  const requestBody = useMemo(
    () =>
      task === 1
        ? {
            task,
            question: activeDraft.question,
            essay: activeDraft.essay,
            chart_type: activeDraft.chartType,
            image_url: activeDraft.imageUrl,
          }
        : {
            task,
            question: activeDraft.question,
            essay: activeDraft.essay,
            topic: activeDraft.topic,
          },
    [task, activeDraft]
  );
  const upstreamRequestBody = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(requestBody).filter(([name]) => name !== "task")
      ),
    [requestBody]
  );
  const upstreamPath = trial
    ? WRITING_TRIAL_PATH
    : `/v1/ielts/writing/task${task}/grade`;
  const exportRequest = useMemo(
    () => ({
      environment,
      skill: "writing" as const,
      title: `Writing Task ${task}`,
      path: upstreamPath,
      headers: [
        { name: "X-User-Identity", value: identityTraceValue },
        { name: "Content-Type", value: "application/json" },
      ],
      body: upstreamRequestBody,
      idempotencyKey: idempotencyKey ?? undefined,
    }),
    [
      environment,
      task,
      upstreamPath,
      identityTraceValue,
      upstreamRequestBody,
      idempotencyKey,
    ]
  );
  /** Every copyable artifact describes the AIHUB call, so Mock offers it too. */
  const copyableExports = useMemo(
    () =>
      step !== 4 || trial
        ? null
        : buildDemoExports({
            ...exportRequest,
            apiKey: liveReady ? apiKey.trim() : undefined,
          }),
    [apiKey, exportRequest, liveReady, step, trial]
  );
  const activeResult = result?.task === task ? result : null;
  /** Informational only: every grade re-checks the allowance upstream. */
  const allowance =
    !trial && isScopeValidated(SCOPE)
      ? sandboxAllowanceFrom(keyCheckResponse)
      : undefined;
  const chartProblem =
    task === 1 && !isFetchableImageUrl(activeDraft.imageUrl ?? "")
      ? "Ảnh biểu đồ chưa hợp lệ. Hãy tải lại ảnh."
      : null;

  const selectMockPrompt = (index: number) => {
    setMockPromptIndexes((current) => ({ ...current, [task]: index }));
    setIdempotencyKey(globalThis.crypto.randomUUID());
    setGradeError(null);
    setGradeResponse(null);
    setGradeTrace(null);
    setGradeAttempted(false);
    setResult(null);
  };

  useEffect(() => {
    if (gradeStatus !== "submitting") return;
    const timer = window.setInterval(
      () => setElapsed(Math.round((Date.now() - startedAt.current) / 1000)),
      1000
    );
    return () => window.clearInterval(timer);
  }, [gradeStatus]);

  const exitTrial = useCallback(() => {
    setTrial(null);
    setTrialProblem(null);
    setCopiedTrialCurl(false);
    setGradeError(null);
    setGradeResponse(null);
    setGradeTrace(null);
    setResult(null);
    setStep(1);
  }, []);

  useEffect(() => {
    if (!trial) return;
    const delay = Date.parse(trial.expires_at) - Date.now();
    const timer = window.setTimeout(
      () => setTrialProblem(TRIAL_EXPIRED),
      delay
    );
    const unsubscribe = subscribeToDemoVisitReset(exitTrial);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [exitTrial, trial]);

  const requestTrial = async () => {
    const generation = selectionGeneration();
    setRequestingTrial(true);
    setKeyError(null);
    try {
      const response = await fetch("/app/api/demo/key/trial", {
        method: "POST",
        cache: "no-store",
      });
      const payload: unknown = await response.json();
      if (generation !== selectionGeneration()) return;
      if (!response.ok) {
        const error = errorFromPayload(payload);
        setKeyError({
          ...error,
          message:
            error.code === "RATE_LIMITED"
              ? "Đã đạt giới hạn cấp mã dùng thử. Bạn có thể xem bài mẫu hoặc dùng mã API của mình."
              : TRIAL_UNAVAILABLE,
        });
        return;
      }
      const grant = readWritingTrialGrant(payload);
      if (response.status !== 201 || !grant) throw new Error();
      if (Date.parse(grant.expires_at) <= Date.now()) {
        setKeyError({ code: "UNAUTHORIZED", message: TRIAL_EXPIRED });
        return;
      }
      setTrial({ ...grant, generation });
      setTrialProblem(null);
      setSkipMock(false);
      setTask(2);
      setIdempotencyKey(globalThis.crypto.randomUUID());
      setGradeError(null);
      setGradeResponse(null);
      setGradeTrace(null);
      setResult(null);
      setStep(2);
    } catch {
      if (generation === selectionGeneration()) {
        setKeyError({
          code: "AI_SERVICE_UNAVAILABLE",
          message: TRIAL_UNAVAILABLE,
        });
      }
    } finally {
      setRequestingTrial(false);
    }
  };

  const copyTrialCurl = async () => {
    if (
      !trial ||
      trial.generation !== selectionGeneration() ||
      !idempotencyKey ||
      trialProblem
    )
      return;
    if (Date.parse(trial.expires_at) <= Date.now()) {
      setTrialProblem(TRIAL_EXPIRED);
      return;
    }
    const { curl } = buildDemoExports({
      ...exportRequest,
      apiKey: trial.api_key,
    });
    try {
      await navigator.clipboard.writeText(curl);
      if (trial.generation === selectionGeneration()) setCopiedTrialCurl(true);
    } catch {
      if (trial.generation !== selectionGeneration()) return;
      setGradeError({
        code: "CLIPBOARD_UNAVAILABLE",
        message:
          "Không sao chép được lệnh cURL. Hãy kiểm tra quyền truy cập clipboard.",
      });
    }
  };

  const validateKey = async () => {
    const submittedKey = apiKey.trim();
    const submittedEnvironment =
      demoEnvironmentHintFromApiKey(submittedKey) ?? environment;
    if (submittedEnvironment !== environment)
      setEnvironment(submittedEnvironment);
    const submittedGeneration = selectionGeneration();
    if (!submittedKey) {
      setKeyError({
        code: "UNAUTHORIZED",
        message: "Dán mã API hoặc chọn xem bài mẫu.",
      });
      return;
    }
    setCheckingKey(true);
    setKeyError(null);
    setSkipMock(false);
    setKeyCheckTrace(null);
    setKeyCheckResponse({ state: "pending", scope: SCOPE });
    let receivedTrace: HttpTrace | null = null;
    try {
      const response = await fetch("/app/api/demo/key/validate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Demo-API-Key": submittedKey,
        },
        body: JSON.stringify({
          environment: submittedEnvironment,
          scope: SCOPE,
        }),
        cache: "no-store",
      });
      // A changed key or environment discards the answer to this question.
      if (
        !isSelectionCurrent(
          submittedKey,
          submittedEnvironment,
          submittedGeneration
        )
      )
        return;
      receivedTrace = httpTrace(response);
      setKeyCheckTrace(receivedTrace);
      const payload: unknown = await response.json().catch(() => null);
      if (
        !isSelectionCurrent(
          submittedKey,
          submittedEnvironment,
          submittedGeneration
        )
      )
        return;
      setKeyCheckResponse(payload);
      if (!response.ok) throw errorFromPayload(payload);
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("data" in payload) ||
        typeof payload.data !== "object" ||
        payload.data === null ||
        !("valid" in payload.data) ||
        payload.data.valid !== true
      ) {
        throw {
          code: "AI_SERVICE_CONTRACT_VIOLATION",
          message:
            "Không đọc được kết quả kiểm tra mã API. Thử lại hoặc xem bài mẫu.",
        } satisfies PublicError;
      }
      if (
        !("user_identity_mode" in payload.data) ||
        !isDemoIdentityMode(payload.data.user_identity_mode)
      ) {
        throw {
          code: "AI_SERVICE_CONTRACT_VIOLATION",
          message:
            "AIHUB chưa xác nhận cách nhận diện người dùng. Hãy thử lại; nếu lỗi tiếp tục, liên hệ bộ phận hỗ trợ.",
        } satisfies PublicError;
      }
      setUserIdentityMode(payload.data.user_identity_mode);
      markScopeValidated(SCOPE);
      setIdempotencyKey(globalThis.crypto.randomUUID());
      setStep(2);
    } catch (caught) {
      if (
        !isSelectionCurrent(
          submittedKey,
          submittedEnvironment,
          submittedGeneration
        )
      )
        return;
      clearScopeValidation();
      const publicError =
        typeof caught === "object" &&
        caught !== null &&
        "code" in caught &&
        "message" in caught
          ? (caught as PublicError)
          : {
              code: "AI_SERVICE_UNAVAILABLE",
              message: "Không kiểm tra được mã API. Thử lại hoặc xem bài mẫu.",
            };
      if (publicError.code === "AI_SERVICE_CONTRACT_VIOLATION")
        setUserIdentityMode(null);
      setKeyError(publicError);
      if (!receivedTrace) {
        setKeyCheckResponse({
          error: { code: publicError.code, message: publicError.message },
          http_response: null,
        });
      }
    } finally {
      setCheckingKey(false);
    }
  };

  const useMock = () => {
    if (trial) exitTrial();
    prepareMockUserIdentity();
    clearScopeValidation();
    setSkipMock(true);
    setKeyError(null);
    setGradeError(null);
    setGradeResponse(null);
    setGradeTrace(null);
    setGradeAttempted(false);
    setResult(null);
    setKeyCheckTrace(null);
    setKeyCheckResponse({
      mode: "mock",
      request: null,
      message: "Đã bỏ qua kiểm tra mã API; đang dùng bài mẫu có sẵn.",
    });
    setIdempotencyKey(globalThis.crypto.randomUUID());
    setStep(2);
  };

  const grade = async () => {
    if (trial && trial.generation !== selectionGeneration()) return;
    setGradeError(null);
    setResult(null);
    if (!liveReady) {
      setGradeAttempted(false);
      setGradeTrace(null);
      const envelope = MOCK_WRITING_RESULTS[task];
      setGradeResponse(envelope);
      setResult({ task, essay: activeDraft.essay, envelope, mode: "mock" });
      return;
    }
    if (chartProblem) {
      setGradeError({ code: "INVALID_REQUEST", message: chartProblem });
      return;
    }
    if (trial && Date.parse(trial.expires_at) <= Date.now()) {
      setTrialProblem(TRIAL_EXPIRED);
      return;
    }
    const identityExpired = !trial && isUserIdentityExpired();
    if (!trial && (identityExpired || !userIdentityValid)) {
      setGradeError({
        code: "INVALID_USER_IDENTITY",
        message: identityExpired
          ? "Assertion đã hết hạn. Hãy lấy assertion mới trước khi tiếp tục."
          : state.userIdentityMode === "signed_assertion"
            ? "Dán Signed User Assertion do máy chủ tổ chức cấp (tối đa 6 KiB)."
            : "Nhập Declared User ID gồm 1–256 ký tự, không chứa khoảng trắng.",
      });
      return;
    }
    // The first Production grade of a visit needs the billable acknowledgement;
    // it is not a spend cap, only a gate the backend still enforces afterwards.
    if (!trial && requiresProductionAcknowledgement()) {
      setGradeError({
        code: "PRODUCTION_ACKNOWLEDGEMENT_REQUIRED",
        message:
          "Hãy xác nhận trong phần “Nơi chấm bài” rằng môi trường thật có thể phát sinh chi phí.",
      });
      return;
    }
    if (!beginGrading()) return;

    const submissionKey =
      (!trial && result?.mode === "live") || !idempotencyKey
        ? globalThis.crypto.randomUUID()
        : idempotencyKey;
    setIdempotencyKey(submissionKey);

    setGradeStatus("submitting");
    setGradeAttempted(true);
    setGradeTrace(null);
    setGradeResponse({
      state: "pending",
      request: `POST ${upstreamPath}`,
    });
    setElapsed(0);
    startedAt.current = Date.now();
    const controller = new AbortController();
    const budget = trial ? 155 : CLIENT_BUDGET_SECONDS;
    const timeout = window.setTimeout(() => controller.abort(), budget * 1000);
    let receivedTrace: HttpTrace | null = null;
    try {
      const response = await fetch("/app/api/demo/scoring/grade", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Demo-API-Key": trial?.api_key ?? apiKey.trim(),
          "X-Demo-Environment": environment,
          "X-Demo-User-Identity": trial?.user_id ?? userIdentity,
          "Idempotency-Key": submissionKey,
          ...(trial ? { [WRITING_VERSION_HEADER]: "2" } : {}),
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
        cache: "no-store",
      });
      const payload: unknown = await response.json().catch(() => null);
      if (trial && trial.generation !== selectionGeneration()) return;
      receivedTrace = httpTrace(response);
      setGradeTrace(receivedTrace);
      setGradeResponse(payload);
      if (!response.ok) throw errorFromPayload(payload);
      const envelope = trial
        ? parseWritingV2Report(payload)
        : isWritingGradingEnvelope(payload)
          ? payload
          : null;
      if (!envelope) {
        throw {
          code: "AI_SERVICE_CONTRACT_VIOLATION",
          message: "Kết quả từ AIHUB không đúng định dạng.",
        } satisfies PublicError;
      }
      setResult({ task, essay: draft.essay, envelope, mode: "live" });
    } catch (caught) {
      if (trial && trial.generation !== selectionGeneration()) return;
      const publicError =
        typeof caught === "object" &&
        caught !== null &&
        "code" in caught &&
        "message" in caught
          ? (caught as PublicError)
          : controller.signal.aborted
            ? {
                code: "AI_SERVICE_TIMEOUT",
                message: `Yêu cầu vượt ${budget} giây.`,
              }
            : {
                code: "AI_SERVICE_UNAVAILABLE",
                message:
                  "Không gửi được yêu cầu. Kiểm tra kết nối rồi thử lại.",
              };
      if (trial && publicError.code === "UNAUTHORIZED") {
        setTrialProblem(TRIAL_EXPIRED);
      } else if (trial && publicError.code === "QUOTA_EXCEEDED") {
        setTrialProblem(TRIAL_QUOTA);
      } else if (
        trial &&
        (publicError.code === "FORBIDDEN" ||
          publicError.code === "IDENTITY_PROVIDER_UNAVAILABLE")
      ) {
        setTrialProblem(TRIAL_PAUSED);
      } else {
        setGradeError(publicError);
      }
      if (!receivedTrace)
        setGradeResponse({
          error: { code: publicError.code, message: publicError.message },
          http_response: null,
        });
    } finally {
      window.clearTimeout(timeout);
      setGradeStatus("idle");
      endGrading();
    }
  };

  const scoringRequestPreview = {
    method: "POST",
    url: `${demoEnvironmentHost(environment)}${upstreamPath}`,
    headers: {
      "X-API-Key": trial
        ? "[REDACTED]"
        : liveReady
          ? apiKey.trim()
          : "[chưa có mã API hợp lệ]",
      "X-User-Identity": identityTraceValue,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey ?? "<generate UUID before submit>",
    },
    body: upstreamRequestBody,
  };

  const requestForStep = () => {
    if (step === 1)
      return pretty(
        skipMock
          ? {
              source: "đã chọn xem bài mẫu",
              http_request: null,
              message: "Đã bỏ qua bước kiểm tra mã API.",
            }
          : {
              source: keyCheckResponse
                ? "đã gửi yêu cầu kiểm tra mã"
                : apiKey.trim()
                  ? "chưa gửi yêu cầu kiểm tra mã"
                  : "chưa nhập mã API",
              browser_to_aihub_bff: {
                method: "POST",
                path: "/app/api/demo/key/validate",
                headers: {
                  "X-Demo-API-Key": apiKey.trim() ? "[REDACTED]" : "(not set)",
                  "Content-Type": "application/json",
                },
                body: { scope: SCOPE },
              },
              bff_to_selected_environment: {
                environment: demoEnvironmentName(environment),
                method: "POST",
                path: "/v1/sandbox/demo/api-keys/validate",
                headers: {
                  "X-API-Key": "[REDACTED]",
                  "Content-Type": "application/json",
                },
                body: { scope: SCOPE },
              },
            }
      );
    if (step === 2)
      return pretty({
        source: "bài mẫu có sẵn",
        http_request: null,
        selection: {
          task,
          question: activeDraft.question,
          ...(task === 1
            ? {
                chart_type: activeDraft.chartType,
                image_url: activeDraft.imageUrl,
              }
            : { topic: activeDraft.topic }),
        },
      });
    if (step === 3)
      return pretty({
        source: liveReady ? "bản xem trước · chưa gửi" : "bài mẫu · chưa gửi",
        planned_request: liveReady
          ? {
              method: "POST",
              browser_to_aihub_bff: "/app/api/demo/scoring/grade",
              bff_to_selected_environment: {
                environment: demoEnvironmentName(environment),
                path: upstreamPath,
              },
              headers: {
                "X-Demo-API-Key": "[REDACTED]",
                "X-Demo-User-Identity": identityTraceValue,
                "Content-Type": "application/json",
                "Idempotency-Key":
                  idempotencyKey ?? "<generated before submit>",
              },
            }
          : null,
        body_preview: requestBody,
        sent: false,
      });
    return pretty(scoringRequestPreview);
  };

  const responseForStep = () => {
    if (step === 1)
      return skipMock
        ? pretty({
            source: "đã chọn xem bài mẫu",
            http_response: null,
            message: "Đã bỏ qua kiểm tra key.",
          })
        : keyCheckResponse
          ? pretty({
              http: keyCheckTrace
                ? {
                    status: keyCheckTrace.status,
                    headers: httpSummary(keyCheckTrace),
                  }
                : null,
              body: keyCheckResponse,
            })
          : pretty({
              http_response: null,
              message: "Chưa kiểm tra mã API.",
            });
    if (step === 2)
      return pretty({
        source: "bài mẫu có sẵn",
        http_response: null,
        task,
        question: activeDraft.question,
        ...(task === 1
          ? {
              chart_type: activeDraft.chartType,
              image_url: activeDraft.imageUrl,
            }
          : { topic: activeDraft.topic }),
      });
    if (step === 3)
      return pretty({
        source: "bản xem trước bài làm",
        http_response: null,
        message: "Chưa gửi bài. Nội dung xem trước nằm ở mục Thông tin gửi đi.",
      });
    if (!liveReady)
      return gradeResponse
        ? pretty(gradeResponse)
        : pretty({
            message: "Chưa xem kết quả mẫu.",
          });
    return gradeResponse
      ? pretty(gradeResponse)
      : pretty({
          message:
            gradeStatus === "submitting"
              ? "Đang chấm bài; chưa có kết quả."
              : "Chưa gửi bài đi chấm.",
        });
  };

  const consoleRequest = requestForStep();
  const consoleResponse = responseForStep();
  const canFallBack =
    trial && (trialProblem || gradeError?.code === "AI_SERVICE_UNAVAILABLE");

  return (
    <DemoWorkbench
      skill="scoring"
      title="Chấm điểm IELTS Writing"
      description="Dùng thử API chấm IELTS Writing Task 2 miễn phí trên Sandbox. Bạn cũng có thể xem bài mẫu hoặc dùng mã API của mình."
      step={step}
      steps={DEMO_STEPS}
      showTrace={step === 4}
      showEnvironmentPicker={
        !trial && demoEnvironmentRequiresSelection(apiKey.trim())
      }
      stepperDisabled={
        grading || gradeStatus === "submitting" || chartUploadBusy
      }
      mode={mode}
      status={
        gradeStatus === "submitting"
          ? `Đang chấm · ${elapsed}s`
          : activeResult
            ? activeResult.mode === "mock"
              ? "Kết quả mẫu có sẵn"
              : gradeTrace
                ? `HTTP ${gradeTrace.status}`
                : "Đã chấm thật"
            : trialProblem
              ? "TRIAL_UNAVAILABLE"
              : (gradeError?.code ?? (keyError ? "KEY INVALID" : "READY"))
      }
      request={consoleRequest}
      response={consoleResponse}
      sensitiveValue={
        state.userIdentityMode === "signed_assertion" ? userIdentity : undefined
      }
      overview={<ScoringFlowOverview />}
      environment={environment}
      onEnvironmentChange={(value) => {
        setEnvironment(value);
        setIdempotencyKey(globalThis.crypto.randomUUID());
      }}
      productionAcknowledged={state.productionAcknowledged}
      requiresProductionAcknowledgement={requiresProductionAcknowledgement()}
      onAcknowledgeProduction={acknowledgeProduction}
      sandboxAllowance={allowance}
      productionKeyValidated={isScopeValidated(SCOPE) && Boolean(apiKey)}
      exports={copyableExports}
      traceNote={
        trial
          ? "Bạn có thể sao chép lệnh cURL chứa mã dùng thử ở bước chấm. Hãy giữ kín nội dung đã sao chép."
          : liveReady
            ? state.userIdentityMode === "signed_assertion"
              ? "Mã API xuất hiện trong thông tin gửi đi; Signed User Assertion được che trong trace và lệnh sao chép."
              : "Mã API xuất hiện trong thông tin gửi đi và lệnh được sao chép. Hãy giữ kín ảnh chụp và nội dung đã sao chép."
            : "Nút này chỉ hiển thị điểm và nhận xét mẫu có sẵn; bài của bạn không được gửi đi chấm."
      }
      exportsContainApiKey={liveReady && !trial}
    >
      <p className="demo-flow-eyebrow">
        BƯỚC {step} / {DEMO_STEPS.length} · {DEMO_STEPS[step - 1]}
      </p>

      {canFallBack && (
        <>
          {trialProblem && (
            <p className="demo-error" role="alert">
              {trialProblem}
            </p>
          )}
          <div className="demo-step-actions">
            <button
              className="demo-btn-secondary"
              disabled={grading}
              onClick={useMock}
              type="button"
            >
              Xem bài mẫu
            </button>
            <button
              className="demo-btn-secondary"
              disabled={grading}
              onClick={exitTrial}
              type="button"
            >
              Dùng mã API của bạn
            </button>
          </div>
        </>
      )}

      {step === 1 && (
        <>
          <h3>Nhập mã API</h3>
          <div className="demo-field">
            <label htmlFor="writing-demo-key">Mã API (không bắt buộc)</label>
            <input
              autoComplete="off"
              disabled={grading || requestingTrial}
              id="writing-demo-key"
              onChange={(event) => {
                setApiKey(event.target.value);
                setIdempotencyKey(globalThis.crypto.randomUUID());
                setSkipMock(false);
                setKeyError(null);
                setKeyCheckResponse(null);
                setKeyCheckTrace(null);
                setGradeError(null);
                setGradeResponse(null);
                setGradeTrace(null);
                setGradeAttempted(false);
                setResult(null);
              }}
              placeholder="Dán mã API của bạn tại đây"
              spellCheck={false}
              type="password"
              value={apiKey}
            />
            <p className="demo-help">
              Mã dùng thử chấm Writing Task 2 trên Sandbox và có hạn sử dụng.
              Dán mã API của bạn nếu muốn chấm thêm Task 1.
            </p>
          </div>
          {keyError && (
            <div className="demo-error" role="alert">
              {keyError.message}
              {keyError.retry_after_ms
                ? ` Thử lại sau ${Math.ceil(keyError.retry_after_ms / 1000)} giây.`
                : ""}
            </div>
          )}
          {isScopeValidated(SCOPE) && apiKey && (
            <div className="demo-success">
              Mã API đã được xác nhận. Mã sẽ được kiểm tra lại mỗi lần bạn gửi
              bài.
            </div>
          )}
          <div className="demo-step-actions">
            <button
              className="demo-btn-primary"
              disabled={grading || checkingKey || requestingTrial}
              onClick={requestTrial}
              type="button"
            >
              {requestingTrial
                ? "Đang cấp mã dùng thử…"
                : "Lấy mã API dùng thử"}
            </button>
            <button
              className="demo-btn-secondary"
              disabled={
                grading || checkingKey || requestingTrial || !apiKey.trim()
              }
              onClick={validateKey}
              type="button"
            >
              {checkingKey ? "Đang kiểm tra · " : null}Kiểm tra mã API
            </button>
            <button
              className="demo-btn-secondary"
              disabled={grading || checkingKey || requestingTrial}
              onClick={useMock}
              type="button"
            >
              Xem bài mẫu
            </button>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          {liveReady && !trial && state.userIdentityMode && (
            <DemoUserIdentityField
              key={state.userIdentityMode}
              disabled={checkingKey || grading}
              id="writing-demo-user-identity"
              mode={state.userIdentityMode}
              onChange={handleUserIdentityChange}
              value={userIdentity}
            />
          )}
          {!liveReady && skipMock && <MockDemoUserIdentityField />}
          <h3>Chọn bài Writing</h3>
          <p>
            {trial
              ? "Mã dùng thử dành cho Writing Task 2 trên Sandbox. Bạn có thể sửa đề và bài viết để chấm thật."
              : liveReady
                ? state.userIdentityMode === "signed_assertion"
                  ? "Mã API đã được xác nhận. Lấy assertion từ endpoint của tổ chức hoặc nhập thủ công, rồi sửa đề và bài viết để chấm thật."
                  : "Mã API đã được xác nhận. Bạn có thể đổi Declared User ID ở trên, sửa đề và bài viết để chấm thật."
                : "Bạn đang xem bài mẫu. Chọn Task và đề để xem trước; nhập mã API ở bước 1 nếu muốn tự sửa và gửi chấm thật."}
          </p>
          {trial && (
            <p className="demo-help">
              Mã có hiệu lực đến{" "}
              <time dateTime={trial.expires_at}>
                {new Date(trial.expires_at).toLocaleString("vi-VN")}
              </time>
              .
            </p>
          )}
          <div
            className="demo-inline-actions"
            role="tablist"
            aria-label="Writing task"
          >
            {(trial ? ([2] as const) : TASKS).map((value) => (
              <button
                aria-selected={task === value}
                className={`demo-btn-secondary ${task === value ? "active" : ""}`}
                data-testid={`tab-task-${value}`}
                key={value}
                onClick={() => {
                  if (trial) return;
                  setTask(value);
                  setIdempotencyKey(globalThis.crypto.randomUUID());
                  setResult(null);
                  setGradeError(null);
                  setGradeResponse(null);
                  setGradeTrace(null);
                  setGradeAttempted(false);
                }}
                role="tab"
                type="button"
              >
                Task {value}
              </button>
            ))}
          </div>
          {task === 1 && (
            <>
              <div className="demo-field">
                <label htmlFor="writing-chart-type">Loại biểu đồ</label>
                <select
                  data-testid="select-chart-type"
                  disabled={!liveReady}
                  id="writing-chart-type"
                  onChange={(event) =>
                    setDraft({ chartType: event.target.value })
                  }
                  value={activeDraft.chartType}
                >
                  {WRITING_TASK1_CHART_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {CHART_TYPE_LABELS[value]}
                    </option>
                  ))}
                </select>
                <p className="demo-help">
                  {liveReady
                    ? "Chọn loại biểu đồ phù hợp với đề bài."
                    : "Đây là thông tin trong bài mẫu. Nhập mã API ở bước 1 để sửa."}
                </p>
              </div>
              <div className="demo-field">
                <span className="demo-field-label">Ảnh biểu đồ</span>
                {/* eslint-disable-next-line @next/next/no-img-element -- Load the published chart directly without a server image proxy. */}
                <img
                  alt="Biểu đồ dùng để chấm Writing Task 1"
                  className="scoring-chart-image"
                  data-testid="scoring-chart-preview"
                  referrerPolicy="no-referrer"
                  src={activeDraft.imageUrl}
                />
                {chartProblem && liveReady && (
                  <div
                    className="demo-error"
                    data-testid="chart-url-problem"
                    role="alert"
                  >
                    {chartProblem}
                  </div>
                )}
                <p className="demo-help">
                  {liveReady
                    ? "Chọn tệp mới bên dưới để thay ảnh biểu đồ này."
                    : "Bài mẫu đang dùng ảnh có sẵn. Nhập mã API ở bước 1 để thay ảnh."}
                </p>
              </div>
              {liveReady && (
                <ChartImageUpload
                  apiKey={apiKey}
                  environment={environment}
                  identity={userIdentity}
                  identityValid={userIdentityValid}
                  identityExpiresAt={userIdentityExpiresAt}
                  grading={grading}
                  onBusyChange={setChartUploadBusy}
                  onUploaded={(imageUrl) => setDraft({ imageUrl })}
                />
              )}
            </>
          )}
          {task === 2 && (
            <div className="demo-field">
              <label htmlFor="writing-topic">Chủ đề</label>
              <input
                data-testid="input-topic"
                disabled={!liveReady}
                id="writing-topic"
                onChange={(event) => setDraft({ topic: event.target.value })}
                value={activeDraft.topic}
              />
              <p className="demo-help">
                {liveReady
                  ? "Nhập chủ đề ngắn, tối đa 200 ký tự."
                  : "Đây là chủ đề trong bài mẫu. Nhập mã API ở bước 1 để sửa."}
              </p>
            </div>
          )}
          <div className="demo-field">
            <label htmlFor={liveReady ? "writing-question" : undefined}>
              {liveReady ? "Đề bài" : "Chọn một đề mẫu"}
            </label>
            {liveReady ? (
              <textarea
                data-testid="input-question"
                id="writing-question"
                onChange={(event) => setDraft({ question: event.target.value })}
                rows={4}
                value={activeDraft.question}
              />
            ) : (
              <div
                className="demo-scenario-list"
                aria-label={`Đề mẫu Writing Task ${task}`}
              >
                {WRITING_DEMO_PROMPTS[task].map((question, index) => (
                  <button
                    aria-pressed={mockPromptIndexes[task] === index}
                    className={
                      mockPromptIndexes[task] === index ? "active" : ""
                    }
                    data-testid={`writing-mock-question-${index + 1}`}
                    key={question}
                    onClick={() => selectMockPrompt(index)}
                    type="button"
                  >
                    <strong>Đề mẫu {index + 1}</strong>
                    <br />
                    <small>{question}</small>
                  </button>
                ))}
              </div>
            )}
            <p className="demo-help">
              {liveReady
                ? "Bạn có thể sửa đề bài. Nội dung này sẽ được dùng khi chấm."
                : "Chọn đề để xem nội dung. Bài làm và điểm mẫu vẫn giữ nguyên; nhập mã API ở bước 1 để tự sửa bài."}
            </p>
          </div>
          <div className="demo-step-actions">
            <button
              className="demo-btn-secondary"
              onClick={trial ? exitTrial : () => setStep(1)}
              type="button"
            >
              {trial ? "Đổi cách thử" : "Quay lại nhập mã API"}
            </button>
            <button
              className="demo-btn-primary"
              onClick={() => {
                if (!trial) setIdempotencyKey(globalThis.crypto.randomUUID());
                setStep(3);
              }}
              type="button"
            >
              Tiếp tục đến bài làm
            </button>
          </div>
        </>
      )}

      {step === 3 && (
        <>
          <h3>Nhập bài làm</h3>
          <p>
            {liveReady
              ? "Mã API đã được xác nhận: bạn có thể sửa bài bên dưới. Nội dung chỉ được gửi đi chấm khi bấm nút ở bước 4."
              : "Đây là bài viết tham khảo và điểm mẫu có sẵn. Nhập mã API ở bước 1 để sửa bài và gửi chấm thật."}
          </p>
          <div className="demo-field">
            <label htmlFor="writing-essay">
              Bài làm ·{" "}
              {activeDraft.essay.trim().split(/\s+/).filter(Boolean).length} từ
            </label>
            <textarea
              data-testid="input-essay"
              id="writing-essay"
              onChange={(event) => setDraft({ essay: event.target.value })}
              readOnly={!liveReady}
              rows={12}
              value={activeDraft.essay}
            />
          </div>
          <div className="demo-step-actions">
            <button
              className="demo-btn-primary"
              disabled={!activeDraft.essay.trim()}
              onClick={() => setStep(4)}
              type="button"
            >
              Xem bước chấm
            </button>
            <button
              className="demo-btn-secondary"
              onClick={() => setStep(2)}
              type="button"
            >
              Quay lại đề
            </button>
          </div>
        </>
      )}

      {step === 4 && (
        <>
          <h3>{liveReady ? "Gửi bài chấm thật" : "Xem kết quả mẫu"}</h3>
          <p>
            {trial
              ? "Bài làm sẽ được chấm bằng Writing Task 2 v2 trên Sandbox."
              : liveReady
                ? "Bài làm sẽ được gửi bằng mã API đã xác nhận. Mỗi lần gửi, mã được kiểm tra lại."
                : "Nút này chỉ hiển thị điểm và nhận xét mẫu có sẵn. Bài của bạn không được gửi đi chấm."}
          </p>
          {gradeError && (
            <div className="demo-error" role="alert">
              {gradeError.message}
              {gradeError.retry_after_ms
                ? ` Thử lại sau ${Math.ceil(gradeError.retry_after_ms / 1000)} giây.`
                : ""}
            </div>
          )}
          <div className="demo-step-actions">
            <button
              className="demo-btn-primary"
              data-testid="button-grade"
              disabled={
                grading ||
                gradeStatus === "submitting" ||
                chartUploadBusy ||
                Boolean(trialProblem) ||
                (liveReady && (!!chartProblem || !activeDraft.essay.trim()))
              }
              onClick={grade}
              type="button"
            >
              {gradeStatus === "submitting"
                ? `Đang chấm ${elapsed}s`
                : liveReady
                  ? `Chấm thật Task ${task}`
                  : `Hiện kết quả mẫu Task ${task}`}
            </button>
            <button
              className="demo-btn-secondary"
              disabled={grading || gradeStatus === "submitting"}
              onClick={() => setStep(3)}
              type="button"
            >
              Sửa bài
            </button>
          </div>
          {trial && !trialProblem && (
            <div className="demo-step-actions">
              <button
                className="demo-btn-secondary"
                onClick={copyTrialCurl}
                type="button"
              >
                Sao chép lệnh cURL Sandbox
              </button>
              <p className="demo-help" role="status">
                {copiedTrialCurl
                  ? "Đã sao chép lệnh cURL. Lệnh chứa mã dùng thử; hãy giữ kín."
                  : "Lệnh cURL chứa mã dùng thử. Hãy giữ kín nội dung đã sao chép."}
              </p>
            </div>
          )}
          {activeResult && (
            <section
              className="demo-result-card"
              aria-label="Kết quả chấm Writing"
            >
              <p className="demo-flow-eyebrow">
                {activeResult.mode === "mock"
                  ? "KẾT QUẢ MẪU"
                  : "KẾT QUẢ CHẤM THẬT"}
              </p>
              <div className="demo-result-band">
                Điểm tổng thể{" "}
                {activeResult.envelope.data.overall_band.toFixed(1)}
              </div>
              <p>{activeResult.envelope.data.summary}</p>
              <div className="demo-result-criteria">
                {activeResult.envelope.data.criteria.map((criterion) => (
                  <div key={criterion.id}>
                    <strong>
                      {criterionLabel(criterion.id, "Tiêu chí chấm")}
                    </strong>
                    <span>{criterion.band.toFixed(1)}</span>
                  </div>
                ))}
              </div>
              <ul>
                {activeResult.envelope.data.suggestions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          )}
          {activeResult && (
            <GradeReport
              result={activeResult.envelope}
              essay={activeResult.essay}
              task={activeResult.task}
              mode={activeResult.mode}
            />
          )}
        </>
      )}
    </DemoWorkbench>
  );
}
