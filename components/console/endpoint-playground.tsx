"use client";

import { useState } from "react";
import {
  CATALOG_AVAILABILITY_LABELS,
  isCallable,
  type CatalogEndpoint,
  type PlaygroundParam,
} from "@/data/console-catalog";
import {
  DEFAULT_DEMO_ENVIRONMENT,
  DEMO_ENVIRONMENTS,
  demoEnvironmentLabel,
  type DemoEnvironment,
} from "@/lib/demo-environments";
import {
  buildRelayRequest,
  relayCurl,
  type RelayResult,
} from "@/lib/playground-relay";

const CLIENT_TIMEOUT_MS = 100_000;

const ERROR_MESSAGES: Record<string, string> = {
  API_KEY_REQUIRED: "Dán API key của Organization vào ô API key.",
  PRODUCTION_NOT_CONFIRMED: "Hãy xác nhận gọi Production trước khi gửi.",
  INVALID_PARAMETER: "Một tham số chưa hợp lệ. Kiểm tra lại các ô bên trên.",
  INVALID_BODY: "Body không phải JSON hợp lệ hoặc quá lớn.",
  PAYLOAD_TOO_LARGE: "Body quá lớn.",
  ENDPOINT_NOT_CALLABLE: "Endpoint này chưa gọi được bằng API key.",
  UPSTREAM_UNAVAILABLE:
    "Không gọi được API sau 90 giây hoặc kết nối bị từ chối. Thử lại sau.",
  AUTH_REQUIRED: "Phiên đăng nhập đã hết hạn. Tải lại trang để đăng nhập lại.",
};

type Outcome =
  { kind: "result"; result: RelayResult } | { kind: "error"; message: string };

function prettyBody(result: RelayResult) {
  if (!result.contentType?.includes("json")) return result.body;
  try {
    return JSON.stringify(JSON.parse(result.body), null, 2);
  } catch {
    return result.body;
  }
}

function statusTone(status: number) {
  if (status >= 200 && status < 300) return "cx-pill--ok";
  if (status >= 500) return "cx-pill--warn";
  return "cx-pill--beta";
}

function initialBody(endpoint: CatalogEndpoint) {
  return endpoint.body?.kind === "json"
    ? JSON.stringify(endpoint.body.sample, null, 2)
    : "";
}

/**
 * Runs the endpoints of one catalog page. The request goes through the
 * Console's relay (the API does not answer browser preflights), with the key
 * pasted here: it stays in this page's memory for the session and is sent only
 * with each Send.
 */
export function EndpointPlayground({
  endpoints,
}: {
  endpoints: CatalogEndpoint[];
}) {
  const [selectedId, setSelectedId] = useState(
    () => (endpoints.find(isCallable) ?? endpoints[0])?.id ?? ""
  );
  const [environment, setEnvironment] = useState<DemoEnvironment>(
    DEFAULT_DEMO_ENVIRONMENT
  );
  const [confirmed, setConfirmed] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [values, setValues] = useState<Record<string, Record<string, string>>>(
    {}
  );
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  // The curl's own UUID. It changes with the request, because reusing an
  // Idempotency-Key with a different body answers 409 IDEMPOTENCY_CONFLICT.
  const [curlUuid, setCurlUuid] = useState(() => crypto.randomUUID());

  const endpoint = endpoints.find((item) => item.id === selectedId);
  if (!endpoint) return null;

  const callable = isCallable(endpoint);
  const production = environment === "production";
  const needsKey = endpoint.auth === "key";
  const bodyText = bodies[endpoint.id] ?? initialBody(endpoint);

  function valueOf(param: PlaygroundParam) {
    return values[endpoint!.id]?.[param.name] ?? param.defaultValue ?? "";
  }

  function effectiveValues(fill: string | (() => string)) {
    return Object.fromEntries(
      endpoint!.params.map((param) => {
        const value = valueOf(param).trim();
        return [
          param.name,
          !value && param.generate === "uuid"
            ? typeof fill === "string"
              ? fill
              : fill()
            : value,
        ];
      })
    );
  }

  const preview = callable
    ? buildRelayRequest({
        endpointId: endpoint.id,
        environment,
        values: effectiveValues(curlUuid),
        body: bodyText,
      })
    : null;
  const curl = preview?.ok === true ? relayCurl(preview.request) : null;

  function requestChanged() {
    setCurlUuid(crypto.randomUUID());
    setCopied(false);
  }

  function select(id: string) {
    setSelectedId(id);
    setOutcome(null);
    requestChanged();
  }

  async function send() {
    if (!endpoint || busy) return;
    setBusy(true);
    setOutcome(null);
    try {
      const trimmedKey = apiKey.trim();
      const response = await fetch("/app/api/playground/request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(needsKey && trimmedKey.length > 0
            ? { "x-playground-api-key": trimmedKey }
            : {}),
          ...(production ? { "x-playground-confirm": "production" } : {}),
        },
        body: JSON.stringify({
          endpointId: endpoint.id,
          environment,
          values: effectiveValues(() => crypto.randomUUID()),
          body: bodyText,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(CLIENT_TIMEOUT_MS),
      });
      const payload: unknown = await response.json().catch(() => null);
      const record =
        typeof payload === "object" && payload !== null
          ? (payload as Record<string, unknown>)
          : null;
      if (response.ok && record && typeof record.status === "number") {
        setOutcome({
          kind: "result",
          result: record as unknown as RelayResult,
        });
      } else {
        const error = record?.error as { code?: unknown } | undefined;
        const code = typeof error?.code === "string" ? error.code : "";
        setOutcome({
          kind: "error",
          message: ERROR_MESSAGES[code] ?? "Không gửi được request. Thử lại.",
        });
      }
    } catch {
      setOutcome({
        kind: "error",
        message: "Không kết nối được tới Console. Kiểm tra mạng rồi thử lại.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function copyCurl() {
    if (!curl) return;
    try {
      await navigator.clipboard.writeText(curl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const canSend =
    callable &&
    !busy &&
    (!needsKey || !production || apiKey.trim().length > 0) &&
    (!production || confirmed);

  return (
    <section aria-label="Playground" className="cx-pg">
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
            <span className="cx-pg-path">{item.path}</span>
            <span className="cx-pg-sum">{item.summary}</span>
          </button>
        ))}
      </nav>

      <div className="cx-pg-main">
        <div className="cx-card">
          <div className="cx-chead">
            <h2>
              <code>
                {endpoint.method} {endpoint.path}
              </code>
            </h2>
            <span className="cx-pill">
              {CATALOG_AVAILABILITY_LABELS[endpoint.availability]}
            </span>
          </div>
          <p className="cx-sub">{endpoint.summary}</p>
          {endpoint.availability === "live" && (
            <p className="cx-src">
              API này đang chạy trên môi trường thật nhưng chưa nằm trong hợp
              đồng OpenAPI đã ghim, nên hình dạng response có thể thay đổi.
            </p>
          )}
          {endpoint.scopes.length > 0 && (
            <p className="cx-src">
              Key cần một trong các scope:{" "}
              {endpoint.scopes.map((scope) => (
                <code key={scope}>{scope} </code>
              ))}
            </p>
          )}
          {!callable && (
            <p className="cx-alert" role="note">
              {endpoint.body?.kind === "multipart"
                ? endpoint.body.note
                : "Endpoint nội bộ, chưa có base URL công khai nên chưa gọi được bằng API key của Organization."}
            </p>
          )}
        </div>

        {callable && (
          <div className="cx-card">
            <fieldset className="cx-pg-env">
              <legend>Môi trường</legend>
              {DEMO_ENVIRONMENTS.map((name) => (
                <label key={name}>
                  <input
                    checked={environment === name}
                    name="pg-environment"
                    onChange={() => {
                      setEnvironment(name);
                      setConfirmed(false);
                      requestChanged();
                    }}
                    type="radio"
                    value={name}
                  />
                  {demoEnvironmentLabel(name)}
                </label>
              ))}
            </fieldset>
            {production && (
              <label className="cx-pg-confirm">
                <input
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                  type="checkbox"
                />
                Tôi hiểu request này chạy trên Production và có thể bị tính phí
                như lượt gọi thật.
              </label>
            )}

            {needsKey && (
              <label className="cx-field" htmlFor="pg-api-key">
                API key{!production ? " (tuỳ chọn trên Sandbox)" : ""}
                <input
                  autoComplete="off"
                  className="cx-inp"
                  id="pg-api-key"
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={
                    production
                      ? "aihub_prod_…"
                      : "Để trống để dùng Sandbox key mặc định, hoặc dán aihub_sandbox_…"
                  }
                  spellCheck={false}
                  type="password"
                  value={apiKey}
                />
                <span className="cx-sub">
                  {production
                    ? "Chỉ giữ trong trang này, không lưu và không ghi log. Tải lại trang là mất."
                    : "Để trống để gọi EduAI Sandbox bằng key mặc định trên server, hoặc dán key Sandbox của riêng bạn."}
                </span>
              </label>
            )}

            {endpoint.params.map((param) => (
              <label
                className="cx-field"
                htmlFor={`pg-${param.name}`}
                key={param.name}
              >
                {param.label}
                {param.required && <span aria-hidden="true"> *</span>}
                <input
                  className="cx-inp"
                  id={`pg-${param.name}`}
                  onChange={(event) => {
                    setValues((current) => ({
                      ...current,
                      [endpoint.id]: {
                        ...current[endpoint.id],
                        [param.name]: event.target.value,
                      },
                    }));
                    requestChanged();
                  }}
                  placeholder={
                    param.generate === "uuid"
                      ? "Để trống để tự tạo khi gửi"
                      : undefined
                  }
                  required={param.required && !param.generate}
                  spellCheck={false}
                  value={valueOf(param)}
                />
              </label>
            ))}

            {endpoint.body?.kind === "json" && (
              <label className="cx-field" htmlFor="pg-body">
                Body (JSON)
                <textarea
                  className="cx-inp cx-pg-body"
                  id="pg-body"
                  onChange={(event) => {
                    setBodies((current) => ({
                      ...current,
                      [endpoint.id]: event.target.value,
                    }));
                    requestChanged();
                  }}
                  rows={14}
                  spellCheck={false}
                  value={bodyText}
                />
              </label>
            )}

            <div className="cx-pg-actions">
              <button
                className="cx-btn cx-btn--p"
                disabled={!canSend}
                onClick={send}
                type="button"
              >
                {busy ? "Đang gửi…" : "Gửi request"}
              </button>
              {curl && (
                <button className="cx-btn" onClick={copyCurl} type="button">
                  {copied ? "Đã copy" : "Copy lệnh curl"}
                </button>
              )}
            </div>
            {curl && needsKey && (
              <p className="cx-src">
                Lệnh đọc key từ biến môi trường <code>API_KEY</code>. Đặt biến
                này bằng key {demoEnvironmentLabel(environment)} của bạn trước
                khi chạy.
              </p>
            )}
            {curl && (
              <pre className="cx-pg-pre" tabIndex={0}>
                {curl}
              </pre>
            )}
          </div>
        )}

        {outcome?.kind === "error" && (
          <p className="cx-alert" role="alert">
            {outcome.message}
          </p>
        )}
        {outcome?.kind === "result" && (
          <div aria-live="polite" className="cx-card">
            <div className="cx-chead">
              <h2>Response</h2>
              <span>
                <span
                  className={`cx-pill ${statusTone(outcome.result.status)}`}
                >
                  {outcome.result.status} {outcome.result.statusText}
                </span>{" "}
                <span className="cx-muted">
                  {(outcome.result.elapsedMs / 1000).toLocaleString("vi-VN", {
                    maximumFractionDigits: 1,
                  })}{" "}
                  giây
                </span>
              </span>
            </div>
            {outcome.result.requestId && (
              <p className="cx-src">
                Request ID: <code>{outcome.result.requestId}</code>
              </p>
            )}
            <pre className="cx-pg-pre" tabIndex={0}>
              {prettyBody(outcome.result) || "(response rỗng)"}
            </pre>
            {outcome.result.truncated && (
              <p className="cx-src">
                Response dài hơn 512 KB, đã cắt bớt phần cuối.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
