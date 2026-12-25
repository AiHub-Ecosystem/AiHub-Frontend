"use client";

import Link from "next/link";
import { Fragment, useRef, useState } from "react";
import { AudioUpload, SampleAudio } from "@/components/console/audio-field";
import { organizationBase } from "@/components/console/console-nav";
import { EndpointReferenceTables } from "@/components/console/endpoint-reference-tables";
import {
  EnvironmentAndKey,
  ParamsAndBody,
} from "@/components/console/endpoint-request-form";
import {
  CodePanel,
  ResponsePanel,
  type Outcome,
} from "@/components/console/endpoint-side-panel";
import { hasLmsScreen, LmsRequest } from "@/components/console/lms/lms-request";
import {
  isCallable,
  type CatalogEndpoint,
  type PlaygroundParam,
} from "@/data/console-catalog";
import { SPEAKING_SAMPLE_QUESTION } from "@/data/speaking-question";
import {
  DEFAULT_DEMO_ENVIRONMENT,
  demoEnvironmentName,
  type DemoEnvironment,
} from "@/lib/demo-environments";
import { paramProblem } from "@/lib/playground-params";
import { buildRelayRequest, type RelayResult } from "@/lib/playground-relay";
import { rememberSandboxCall } from "@/lib/sandbox-calls";
import {
  isSandboxOrganization,
  SANDBOX_API_KEY,
} from "@/lib/sandbox-organization";

/** Longer than the relay's sample download and upstream call together. */
const CLIENT_TIMEOUT_MS = 145_000;
/** What a slow line may need to upload 25 MB before the API starts. */
const UPLOAD_ALLOWANCE_MS = 120_000;
/** Stands in the code until a recording is chosen. */
const OWN_FILE_NAME = "answer.mp3";
/** The width at which the response sits below the form, not beside it. */
const STACKED = "(max-width: 960px)";

const ERROR_MESSAGES: Record<string, string> = {
  API_KEY_REQUIRED:
    "Chưa có Sandbox key mặc định. Mở Organization Sandbox để thử với dữ liệu mẫu, hoặc chọn “Dán key Sandbox khác…” nếu bạn đã có key.",
  PRODUCTION_NOT_CONFIRMED: "Hãy xác nhận gọi Production trước khi gửi.",
  INVALID_PARAMETER: "Một tham số chưa hợp lệ. Kiểm tra lại các ô tham số.",
  INVALID_BODY: "Body không phải JSON hợp lệ hoặc quá lớn.",
  INVALID_AUDIO:
    "File audio không hợp lệ. Dùng WAV, MP3, M4A, WebM hoặc OGG, tối đa 25 MB.",
  PAYLOAD_TOO_LARGE: "Request quá lớn.",
  ENDPOINT_NOT_CALLABLE: "Endpoint này chưa gọi được bằng API key.",
  SAMPLE_FILE_UNAVAILABLE:
    "Chưa tải được file audio mẫu của EduAI nên chưa gửi request. Thử lại sau.",
  UPSTREAM_UNAVAILABLE:
    "Không gọi được API sau 130 giây hoặc kết nối bị từ chối. Thử lại sau.",
  AUTH_REQUIRED: "Phiên đăng nhập đã hết hạn. Tải lại trang để đăng nhập lại.",
};

function initialBody(endpoint: CatalogEndpoint) {
  return endpoint.body ? JSON.stringify(endpoint.body.sample, null, 2) : "";
}

function errorCodeOf(body: string): string | null {
  try {
    const code = JSON.parse(body)?.error?.code;
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
}

/** The path may wrap, but only after a slash. */
function EndpointPath({ endpoint }: { endpoint: CatalogEndpoint }) {
  return (
    <p className="cx-req-path">
      <span className={`cx-pg-method cx-pg-method--${endpoint.method}`}>
        {endpoint.method}
      </span>
      <span>
        {endpoint.path.split("/").map((part, index) => (
          <Fragment key={index}>
            {index > 0 && (
              <>
                /<wbr />
              </>
            )}
            {part}
          </Fragment>
        ))}
      </span>
    </p>
  );
}

function ScopeDetails({ scopes }: { scopes: string[] }) {
  return (
    <details className="cx-pg-adv">
      <summary>
        Quyền của API key
        <span>
          {scopes.length > 1 ? `một trong ${scopes.length} scope` : scopes[0]}
        </span>
      </summary>
      <p>
        {scopes.length > 1
          ? "Key chỉ cần một trong các scope sau, không cần đủ tất cả:"
          : "Scope được chọn khi tạo key."}
      </p>
      <p className="cx-pg-row">
        {scopes.map((scope) => (
          <code className="cx-pill cx-pill--plain" key={scope}>
            {scope}
          </code>
        ))}
      </p>
    </details>
  );
}

/**
 * Runs the endpoints of one catalog page: what to send on the left, its code
 * and its response on the right. The request goes through the Console's relay
 * (the API does not answer browser preflights), with the key pasted here: it
 * stays in this page's memory for the session and is sent only with each Send.
 * In the Sandbox Organization the ready key is already chosen and the relay
 * answers with sample data.
 */
export function EndpointPlayground({
  endpoints,
  organizationId,
  initialEndpointId,
  canCreateKeys = false,
}: {
  endpoints: CatalogEndpoint[];
  organizationId: string;
  initialEndpointId?: string;
  canCreateKeys?: boolean;
}) {
  const [selectedId, setSelectedId] = useState(
    () =>
      (
        endpoints.find((item) => item.id === initialEndpointId) ??
        endpoints.find(isCallable) ??
        endpoints[0]
      )?.id ?? ""
  );
  const [environment, setEnvironment] = useState<DemoEnvironment>(
    DEFAULT_DEMO_ENVIRONMENT
  );
  const [confirmed, setConfirmed] = useState(false);
  const [ownKey, setOwnKey] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [values, setValues] = useState<Record<string, Record<string, string>>>(
    {}
  );
  const [bodies, setBodies] = useState<Record<string, string>>({});
  // Kept in this page only, and sent only with a Production request.
  const [recording, setRecording] = useState<File | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  // The LMS screens in place of the code, kept while moving between endpoints.
  const [demo, setDemo] = useState(false);
  const [json, setJson] = useState<boolean | null>(null);
  const [sentBody, setSentBody] = useState("");
  // The shown code's own UUID. It changes with the request, because reusing an
  // Idempotency-Key with a different body answers 409 IDEMPOTENCY_CONFLICT.
  const [codeUuid, setCodeUuid] = useState(() => crypto.randomUUID());
  // Counts sends and endpoint changes, so a late answer to an endpoint the
  // reader has left is dropped instead of shown under another one.
  const run = useRef(0);
  const responseRef = useRef<HTMLElement>(null);

  const endpoint = endpoints.find((item) => item.id === selectedId);
  if (!endpoint) return null;

  const callable = isCallable(endpoint);
  const sandbox = isSandboxOrganization(organizationId);
  const production = environment === "production";
  const needsKey = endpoint.auth === "key";
  const pastesKey = needsKey && !sandbox && (production || ownKey);
  const sampleFile =
    endpoint.body?.kind === "multipart" ? endpoint.body.file : null;
  const uploads = sampleFile !== null && production;
  const bodyText = bodies[endpoint.id] ?? initialBody(endpoint);
  const base = organizationBase(organizationId);

  const valueOf = (param: PlaygroundParam) =>
    values[endpoint.id]?.[param.name] ?? param.defaultValue ?? "";
  const problemOf = (param: PlaygroundParam) =>
    paramProblem(param, valueOf(param));

  function effectiveValues(
    uuid: () => string,
    overrides: Record<string, string> = {}
  ) {
    return Object.fromEntries(
      endpoint!.params.map((param) => {
        const value = (overrides[param.name] ?? valueOf(param)).trim();
        return [
          param.name,
          !value && param.generate === "uuid" ? uuid() : value,
        ];
      })
    );
  }

  const problem =
    endpoint.params.map(problemOf).find((item) => item !== null) ?? null;
  const preview = callable
    ? buildRelayRequest({
        endpointId: endpoint.id,
        environment,
        values: effectiveValues(() => codeUuid),
        body: bodyText,
        fileName: uploads ? (recording?.name ?? OWN_FILE_NAME) : undefined,
      })
    : null;
  const request = preview?.ok && !problem ? preview.request : null;

  /** Why Send is off, said beside the button. */
  const blocked =
    problem ??
    (preview?.ok === false ? ERROR_MESSAGES[preview.reason] : undefined) ??
    (pastesKey && !apiKey.trim()
      ? "Dán API key để gửi."
      : uploads && !recording
        ? "Chọn file audio để gửi."
        : production && !confirmed
          ? "Xác nhận gọi Production để gửi."
          : null);

  function setValue(param: PlaygroundParam, value: string) {
    setValues((current) => ({
      ...current,
      [endpoint!.id]: { ...current[endpoint!.id], [param.name]: value },
    }));
    setCodeUuid(crypto.randomUUID());
  }

  function setBody(value: string) {
    setBodies((current) => ({ ...current, [endpoint!.id]: value }));
    setCodeUuid(crypto.randomUUID());
  }

  function showDemo(value: boolean) {
    setDemo(value);
    setJson(null);
  }

  function select(id: string) {
    run.current += 1;
    setSelectedId(id);
    setOutcome(null);
    setBusy(false);
    setCodeUuid(crypto.randomUUID());
  }

  async function send(overrides: Record<string, string> = {}) {
    if (!endpoint || busy || blocked) return;
    const current = ++run.current;
    const settle = (next: Outcome) => {
      if (run.current !== current) return;
      setOutcome(next);
      setBusy(false);
    };
    setBusy(true);
    setOutcome(null);
    setSentBody(bodyText);
    // An LMS moves on to the result page once the learner submits.
    if (demo || window.matchMedia(STACKED).matches)
      responseRef.current?.scrollIntoView({ block: "start" });
    const payload = JSON.stringify({
      endpointId: endpoint.id,
      environment,
      ...(sandbox ? { organizationId } : {}),
      values: effectiveValues(() => crypto.randomUUID(), overrides),
      body: bodyText,
    });
    let body: string | FormData = payload;
    if (uploads && recording) {
      body = new FormData();
      body.set("request", payload);
      body.set("audio", recording, recording.name);
    }
    try {
      const response = await fetch("/app/api/playground/request", {
        method: "POST",
        headers: {
          // A form writes its own Content-Type, with its boundary.
          ...(typeof body === "string"
            ? { "Content-Type": "application/json" }
            : {}),
          ...(pastesKey ? { "x-playground-api-key": apiKey.trim() } : {}),
          ...(production ? { "x-playground-confirm": "production" } : {}),
        },
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(
          CLIENT_TIMEOUT_MS +
            (typeof body === "string" ? 0 : UPLOAD_ALLOWANCE_MS)
        ),
      });
      const answer: unknown = await response.json().catch(() => null);
      const record =
        typeof answer === "object" && answer !== null
          ? (answer as Record<string, unknown>)
          : null;
      if (response.ok && record && typeof record.status === "number") {
        const result = record as unknown as RelayResult;
        if (sandbox && result.requestId)
          rememberSandboxCall({
            request_id: result.requestId,
            created_at: new Date().toISOString(),
            method: endpoint.method,
            path: endpoint.path,
            status: result.status,
            error_code: errorCodeOf(result.body),
            environment: "sandbox",
            api_key_name: SANDBOX_API_KEY.name,
            total_ms: result.elapsedMs,
            ai_ms: null,
            billable: false,
          });
        settle({ kind: "result", result, environment });
      } else {
        const error = record?.error as { code?: unknown } | undefined;
        const code = typeof error?.code === "string" ? error.code : "";
        settle({
          kind: "error",
          message: ERROR_MESSAGES[code] ?? "Không gửi được request. Thử lại.",
        });
      }
    } catch {
      settle({
        kind: "error",
        message: "Không kết nối được tới Console. Kiểm tra mạng rồi thử lại.",
      });
    }
  }

  const audioField = !sampleFile ? null : uploads ? (
    <AudioUpload
      field={sampleFile.field}
      file={recording}
      onFile={setRecording}
    />
  ) : (
    <SampleAudio
      field={sampleFile.field}
      file={sampleFile}
      fixedAnswer={sandbox}
      question={SPEAKING_SAMPLE_QUESTION.prompt_text}
    />
  );

  return (
    <section
      aria-label="Playground"
      className="cx-pg"
      data-demo={demo || undefined}
    >
      <nav aria-label="Endpoint" className="cx-pg-list">
        {endpoints.map((item) => (
          <button
            aria-current={item.id === endpoint.id ? "true" : undefined}
            className="cx-pg-item"
            key={item.id}
            onClick={() => select(item.id)}
            type="button"
          >
            <span className={`cx-pg-method cx-pg-method--${item.method}`}>
              {item.method}
            </span>
            <span>{item.summary}</span>
          </button>
        ))}
      </nav>

      <div className="cx-pg-main">
        {callable ? (
          <form
            aria-label="Gửi request"
            className="cx-req"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <div className="cx-req-bar">
              <EndpointPath endpoint={endpoint} />
              <button
                aria-label="Gửi request"
                className="cx-req-send"
                disabled={busy || blocked !== null}
                title="Enter, hoặc ⌘/Ctrl + Enter trong ô Body"
                type="submit"
              >
                {busy ? (
                  <span aria-hidden="true" className="cx-code-spin" />
                ) : (
                  <svg
                    aria-hidden="true"
                    fill="currentColor"
                    height="12"
                    viewBox="0 0 12 12"
                    width="12"
                  >
                    <path d="M2.5 1.6v8.8a.6.6 0 0 0 .9.5l7.2-4.4a.6.6 0 0 0 0-1L3.4 1.1a.6.6 0 0 0-.9.5Z" />
                  </svg>
                )}
                {busy ? "Đang gửi" : "Gửi"}
              </button>
            </div>
            {sandbox ? (
              <div className="cx-req-ctx">
                {needsKey
                  ? `Dùng ${SANDBOX_API_KEY.name} có sẵn`
                  : "Gọi được ngay, không cần API key"}
                <span className="cx-req-cost">Miễn phí</span>
              </div>
            ) : (
              <EnvironmentAndKey
                apiKey={apiKey}
                confirmed={confirmed}
                environment={environment}
                needsKey={needsKey}
                onApiKey={setApiKey}
                onConfirmed={setConfirmed}
                onEnvironment={(name) => {
                  setEnvironment(name);
                  setConfirmed(false);
                  // A key for one Environment must not follow into the other.
                  setApiKey("");
                }}
                onOwnKey={(value) => {
                  setOwnKey(value);
                  setApiKey("");
                }}
                ownKey={ownKey}
              />
            )}
            <p className="cx-req-blocked" role="status">
              {busy ? null : blocked}
            </p>
            <ParamsAndBody
              audio={audioField}
              bodyText={bodyText}
              endpoint={endpoint}
              onBody={(value) => setBody(value)}
              onResetBody={
                bodyText === initialBody(endpoint)
                  ? null
                  : () => setBody(initialBody(endpoint))
              }
              onValue={setValue}
              problemOf={problemOf}
              valueOf={valueOf}
            />
            {needsKey && <ScopeDetails scopes={endpoint.scopes} />}
          </form>
        ) : (
          <div className="cx-req">
            <div className="cx-req-bar">
              <EndpointPath endpoint={endpoint} />
            </div>
            <p className="cx-req-blocked" role="note">
              Endpoint này chưa gọi được bằng API key của Organization.
            </p>
          </div>
        )}

        <EndpointReferenceTables endpoint={endpoint} />
      </div>

      <div className="cx-pg-side">
        {callable && (
          <CodePanel
            demo={demo}
            generated={codeUuid}
            note={
              !needsKey ? null : sandbox ? (
                <>
                  Code này gọi API thật và đọc key từ biến <code>API_KEY</code>.
                  Key có sẵn của Sandbox chỉ chạy trong Playground.
                </>
              ) : (
                <>
                  Đặt biến <code>API_KEY</code> bằng key{" "}
                  {demoEnvironmentName(environment)} của bạn trước khi chạy.
                  {canCreateKeys && production && (
                    <>
                      {" "}
                      <Link href={`${base}/api-keys`}>Tạo key</Link>
                    </>
                  )}
                </>
              )
            }
            onDemo={showDemo}
            request={request}
            screen={
              hasLmsScreen(endpoint.id) ? (
                <LmsRequest
                  audio={audioField}
                  blocked={blocked}
                  bodyText={bodyText}
                  busy={busy}
                  endpoint={endpoint}
                  onBody={setBody}
                  onSend={() => void send()}
                  onValue={setValue}
                  valueOf={valueOf}
                />
              ) : null
            }
          />
        )}
        <ResponsePanel
          busy={busy}
          demo={demo}
          endpoint={endpoint}
          gradingHref={`${base}/ielts/cham-chua/writing`}
          json={json}
          key={endpoint.id}
          // Only the Sandbox keeps a log the Console can show today.
          logHref={
            sandbox
              ? (requestId) =>
                  `${base}/logs?request_id=${encodeURIComponent(requestId)}`
              : null
          }
          onNextPage={(cursor) => {
            const param = endpoint.params.find(
              (item) => item.name === "cursor"
            );
            if (param) setValue(param, cursor);
            void send({ cursor });
          }}
          onGradeAnswer={(exercise, question, answer) => {
            const id = "bai-tap.writing.grade";
            setBodies((current) => ({
              ...current,
              [id]: JSON.stringify(
                {
                  exercise_type: exercise.type,
                  instruction: exercise.instruction,
                  question_no: Number(question.id),
                  question_text: question.text,
                  question_image: question.imageUrl,
                  hint: question.hints,
                  sample_answer: question.sampleAnswer,
                  ai_grading_rubric: question.rubric,
                  note: null,
                  user_answer: answer,
                },
                null,
                2
              ),
            }));
            showDemo(true);
            select(id);
          }}
          onJson={setJson}
          onOpenTest={(testId) => {
            const id = endpoint.id.replace(/tests$/u, "test");
            setValues((current) => ({
              ...current,
              [id]: { ...current[id], id: testId },
            }));
            showDemo(true);
            select(id);
          }}
          onReset={() => setOutcome(null)}
          outcome={outcome}
          panelRef={responseRef}
          sandbox={sandbox}
          sentBody={outcome ? sentBody : initialBody(endpoint)}
        />
      </div>
    </section>
  );
}
