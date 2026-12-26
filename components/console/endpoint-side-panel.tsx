"use client";

import Link from "next/link";
import { useState, type ReactNode, type Ref } from "react";
import { CopyButton } from "@/components/console/copy-button";
import { CodeView } from "@/components/console/code-view";
import { LmsResponse } from "@/components/console/lms/lms-response";
import { QuestionCards } from "@/components/console/question-cards";
import type { CatalogEndpoint } from "@/data/console-catalog";
import { sampleResponses } from "@/data/endpoint-reference";
import {
  demoEnvironmentName,
  type DemoEnvironment,
} from "@/lib/demo-environments";
import { lmsView, type Exercise, type ExerciseQuestion } from "@/lib/lms-view";
import {
  CODE_LANGUAGES,
  requestCode,
  type CodeLanguage,
} from "@/lib/playground-code";
import { nextCursor } from "@/lib/playground-params";
import type { RelayRequest, RelayResult } from "@/lib/playground-relay";
import { SANDBOX_DATA_LABEL } from "@/lib/sandbox-organization";
import { playableQuestions } from "@/lib/speaking-questions";

export type Outcome =
  | { kind: "result"; result: RelayResult; environment: DemoEnvironment }
  | { kind: "error"; message: string };

function prettyBody(result: RelayResult) {
  if (!result.contentType?.includes("json")) return result.body;
  try {
    return JSON.stringify(JSON.parse(result.body), null, 2);
  } catch {
    return result.body;
  }
}

function statusTone(status: number) {
  if (status >= 200 && status < 300) return "ok";
  return status >= 500 ? "err" : "warn";
}

function duration(ms: number) {
  return ms < 1000
    ? `${ms} ms`
    : `${(ms / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} giây`;
}

function errorCode(body: unknown) {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" ? code : "OK";
}

/** The request as code, or as the LMS screen that sends it. */
export function CodePanel({
  request,
  generated,
  note,
  screen,
  demo,
  onDemo,
}: {
  /** Null while the form holds a value that cannot be sent. */
  request: RelayRequest | null;
  generated: string;
  note: ReactNode;
  /** The LMS screen of this endpoint, or null when it has none. */
  screen: ReactNode;
  demo: boolean;
  onDemo: (value: boolean) => void;
}) {
  const [language, setLanguage] = useState<CodeLanguage>("curl");
  const code = request ? requestCode(language, request, generated) : "";
  const showsScreen = demo && screen !== null;
  return (
    <section aria-label="Code mẫu" className="cx-code">
      <div className="cx-code-h">
        {screen === null ? (
          <h2>Request</h2>
        ) : (
          <div
            aria-label="Cách gửi request"
            className="cx-code-switch"
            role="group"
          >
            <button
              aria-pressed={!showsScreen}
              onClick={() => onDemo(false)}
              type="button"
            >
              Request
            </button>
            <button
              aria-pressed={showsScreen}
              onClick={() => onDemo(true)}
              title="Thao tác như trên trang học để gửi request này"
              type="button"
            >
              Demo
            </button>
          </div>
        )}
        <div aria-label="Ngôn ngữ" className="cx-code-tabs" role="group">
          {CODE_LANGUAGES.map((item) => (
            <button
              aria-pressed={!showsScreen && item.id === language}
              key={item.id}
              onClick={() => {
                setLanguage(item.id);
                onDemo(false);
              }}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
        <CopyButton disabled={!request} icon label="Copy code" text={code} />
      </div>
      {showsScreen ? (
        screen
      ) : request ? (
        <CodeView label="Code của request" language={language} text={code} />
      ) : (
        <p className="cx-code-msg">
          Sửa các ô đang báo lỗi để xem code của request này.
        </p>
      )}
      {note && !showsScreen && <p className="cx-code-f">{note}</p>}
    </section>
  );
}

/** Sample responses until a request is sent, then the real answer. */
export function ResponsePanel({
  endpoint,
  outcome,
  busy,
  sandbox,
  logHref,
  onNextPage,
  onReset,
  panelRef,
  demo,
  json,
  onJson,
  sentBody,
  gradingHref,
  onOpenTest,
  onGradeAnswer,
}: {
  endpoint: CatalogEndpoint;
  outcome: Outcome | null;
  busy: boolean;
  sandbox: boolean;
  /** Where the request's log is, when the Console can show one. */
  logHref: ((requestId: string) => string) | null;
  onNextPage: (cursor: string) => void;
  onReset: () => void;
  panelRef: Ref<HTMLElement>;
  demo: boolean;
  /** The view the reader picked; null until they pick one. */
  json: boolean | null;
  onJson: (value: boolean) => void;
  /** The body this response answers. */
  sentBody: string;
  gradingHref: string;
  onOpenTest: (id: string) => void;
  onGradeAnswer: (
    exercise: Exercise,
    question: ExerciseQuestion,
    answer: string
  ) => void;
}) {
  const samples = sampleResponses(endpoint);
  const [status, setStatus] = useState<number | null>(null);
  const sample = samples.find((item) => item.status === status) ?? samples[0];
  const result = !busy && outcome?.kind === "result" ? outcome.result : null;
  const error = !busy && outcome?.kind === "error" ? outcome.message : null;
  const showsSample = !busy && !outcome;
  const text = result
    ? prettyBody(result)
    : showsSample && sample
      ? JSON.stringify(sample.body, null, 2)
      : "";
  const questions = result || demo ? playableQuestions(text) : [];
  const view = questions.length > 0 ? null : lmsView(text);
  const showsJson = json ?? (!demo && questions.length === 0);
  const cursor =
    result && endpoint.params.some((param) => param.name === "cursor")
      ? nextCursor(result.body)
      : null;

  return (
    <section
      aria-busy={busy}
      aria-label="Response"
      className="cx-code"
      ref={panelRef}
    >
      <div className="cx-code-h">
        <h2>{showsSample ? "Response mẫu" : "Response"}</h2>
        {result && outcome?.kind === "result" && (
          <div aria-live="polite" className="cx-code-meta">
            <span
              className={`cx-code-status cx-code-status--${statusTone(result.status)}`}
            >
              {result.status} {result.statusText}
            </span>
            <span>{duration(result.elapsedMs)}</span>
            <span>
              {sandbox
                ? SANDBOX_DATA_LABEL
                : demoEnvironmentName(outcome.environment)}
            </span>
          </div>
        )}
        {showsSample && sample && samples.length > 1 && (
          <span
            className={`cx-code-status cx-code-status--${statusTone(sample.status)}`}
          >
            <select
              aria-label="Mã trạng thái của response mẫu"
              onChange={(event) => setStatus(Number(event.target.value))}
              value={sample.status}
            >
              {samples.map((item) => (
                <option key={item.status} value={item.status}>
                  {item.status} {errorCode(item.body)}
                </option>
              ))}
            </select>
          </span>
        )}
        <CopyButton disabled={!text} icon label="Copy response" text={text} />
      </div>

      {(questions.length > 0 || view) && (
        <div aria-label="Cách xem" className="cx-code-views" role="group">
          <div className="cx-code-tabs">
            <button
              aria-pressed={!showsJson}
              onClick={() => onJson(false)}
              type="button"
            >
              {view ? "Giao diện" : `Nghe thử (${questions.length} câu)`}
            </button>
            <button
              aria-pressed={showsJson}
              onClick={() => onJson(true)}
              type="button"
            >
              JSON
            </button>
          </div>
        </div>
      )}

      {busy ? (
        <p className="cx-code-msg" role="status">
          <span aria-hidden="true" className="cx-code-spin" />
          {endpoint.method === "POST"
            ? "Đang chờ response. API dùng AI có thể mất đến 2 phút, giữ trang này mở."
            : "Đang chờ response, thường chỉ mất vài giây."}
        </p>
      ) : error ? (
        <p className="cx-code-msg cx-code-msg--err" role="alert">
          {error}
        </p>
      ) : view && !showsJson ? (
        <LmsResponse
          gradingHref={gradingHref}
          key={result?.requestId ?? "sample"}
          onGradeAnswer={onGradeAnswer}
          // Sample test ids exist only in the Sandbox Organization.
          onOpenTest={showsSample && !sandbox ? null : onOpenTest}
          sentBody={sentBody}
          view={view}
        />
      ) : questions.length > 0 && !showsJson ? (
        <QuestionCards
          key={result?.requestId ?? "sample"}
          production={
            outcome?.kind === "result" && outcome.environment === "production"
          }
          questions={questions}
        />
      ) : (
        <CodeView
          label="Nội dung response"
          language="json"
          text={text || "(response rỗng)"}
        />
      )}

      {result?.truncated && (
        <p className="cx-code-f">
          Response dài hơn 512 KB, đã cắt bớt phần cuối.
        </p>
      )}
      {result && sandbox && (
        <p className="cx-code-f">
          Chi phí: 0 đ. Kết quả không đổi theo nội dung bạn gửi.
        </p>
      )}
      {outcome && !busy && (
        <div className="cx-code-f cx-code-actions">
          {result?.requestId && (
            <span className="cx-code-id">
              <code>{result.requestId}</code>
              <CopyButton
                icon
                label="Copy request_id"
                text={result.requestId}
              />
            </span>
          )}
          {logHref && result?.requestId && (
            <Link href={logHref(result.requestId)}>Xem log</Link>
          )}
          {cursor && (
            <button onClick={() => onNextPage(cursor)} type="button">
              Trang tiếp
            </button>
          )}
          <button onClick={onReset} type="button">
            Xem mẫu
          </button>
        </div>
      )}
    </section>
  );
}
