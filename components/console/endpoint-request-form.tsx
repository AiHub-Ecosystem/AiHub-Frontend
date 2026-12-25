"use client";

import { useState, type ReactNode } from "react";
import type { CatalogEndpoint, PlaygroundParam } from "@/data/console-catalog";
import {
  DEMO_ENVIRONMENTS,
  demoEnvironmentName,
  type DemoEnvironment,
} from "@/lib/demo-environments";

function ParamField({
  param,
  value,
  problem,
  onChange,
}: {
  param: PlaygroundParam;
  value: string;
  problem: string | null;
  onChange: (value: string) => void;
}) {
  const id = `pg-${param.name}`;
  // An untouched required field is explained beside the Send button instead.
  const shown = value.trim() ? problem : null;
  const described = `${id}-help${shown ? ` ${id}-error` : ""}`;
  return (
    <div className="cx-param">
      <div className="cx-param-h">
        <label htmlFor={id}>{param.name}</label>
        <span className="cx-param-type">
          {param.type}
          {param.required && <em>bắt buộc</em>}
        </span>
      </div>
      <div className="cx-param-v">
        {param.options ? (
          <select
            aria-describedby={described}
            className="cx-inp"
            id={id}
            onChange={(event) => onChange(event.target.value)}
            value={value}
          >
            {!param.required && <option value="">Tất cả</option>}
            {param.options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        ) : (
          <input
            aria-describedby={described}
            aria-invalid={shown ? true : undefined}
            autoComplete="off"
            className="cx-inp"
            id={id}
            inputMode={param.type === "integer" ? "numeric" : undefined}
            onChange={(event) => onChange(event.target.value)}
            placeholder={
              param.generate === "uuid" ? "Tự tạo khi gửi" : param.placeholder
            }
            required={param.required && !param.generate}
            spellCheck={false}
            value={value}
          />
        )}
        {shown && (
          <p className="cx-param-err" id={`${id}-error`} role="alert">
            {shown}
          </p>
        )}
        <p id={`${id}-help`}>{param.help}</p>
      </div>
    </div>
  );
}

/**
 * Headers most customers never change, already filled in. Their values stay
 * readable while closed, because the request still sends them.
 */
function AdvancedParams({
  params,
  valueOf,
  problemOf,
  onValue,
}: {
  params: PlaygroundParam[];
  valueOf: (param: PlaygroundParam) => string;
  problemOf: (param: PlaygroundParam) => string | null;
  onValue: (param: PlaygroundParam, value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (params.length === 0) return null;
  // A problem in here blocks Send, so it must not stay hidden.
  const blocked = params.some((param) => problemOf(param) !== null);
  return (
    <details
      className="cx-pg-adv"
      onToggle={(event) => setOpen(event.currentTarget.open)}
      open={open || blocked}
    >
      <summary>
        Nâng cao
        <span>
          {params
            .filter((param) => !param.generate || valueOf(param).trim())
            .map(
              (param) => `${param.name}: ${valueOf(param).trim() || "trống"}`
            )
            .join(" · ")}
        </span>
      </summary>
      {params.map((param) => (
        <ParamField
          key={param.name}
          onChange={(value) => onValue(param, value)}
          param={param}
          problem={problemOf(param)}
          value={valueOf(param)}
        />
      ))}
    </details>
  );
}

export function ParamsAndBody({
  endpoint,
  valueOf,
  problemOf,
  onValue,
  bodyText,
  onBody,
  onResetBody,
  audio,
}: {
  endpoint: CatalogEndpoint;
  valueOf: (param: PlaygroundParam) => string;
  problemOf: (param: PlaygroundParam) => string | null;
  onValue: (param: PlaygroundParam, value: string) => void;
  bodyText: string;
  onBody: (value: string) => void;
  /** Null while the body is still the sample. */
  onResetBody: (() => void) | null;
  /** The recording a multipart body carries, above its text fields. */
  audio: ReactNode;
}) {
  const params = endpoint.params.filter((param) => !param.advanced);
  return (
    <>
      {params.length > 0 && (
        <>
          <h2 className="cx-req-h">Tham số</h2>
          {params.map((param) => (
            <ParamField
              key={param.name}
              onChange={(value) => onValue(param, value)}
              param={param}
              problem={problemOf(param)}
              value={valueOf(param)}
            />
          ))}
        </>
      )}
      {audio}
      {endpoint.body && (
        <div className="cx-pg-bodywrap">
          <div className="cx-req-h">
            <label htmlFor="pg-body">
              {endpoint.body.kind === "json"
                ? "Body (JSON)"
                : "Các field của form (JSON)"}
            </label>
            {onResetBody && (
              <button onClick={onResetBody} type="button">
                Khôi phục mẫu
              </button>
            )}
          </div>
          <textarea
            className="cx-pg-body"
            id="pg-body"
            onChange={(event) => onBody(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
                return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
            rows={endpoint.body.kind === "json" ? 12 : 8}
            spellCheck={false}
            value={bodyText}
          />
        </div>
      )}
      <AdvancedParams
        onValue={onValue}
        params={endpoint.params.filter((param) => param.advanced)}
        problemOf={problemOf}
        valueOf={valueOf}
      />
    </>
  );
}

/** Where the request runs and which key it uses, in a real Organization. */
export function EnvironmentAndKey({
  needsKey,
  environment,
  onEnvironment,
  ownKey,
  onOwnKey,
  apiKey,
  onApiKey,
  confirmed,
  onConfirmed,
}: {
  needsKey: boolean;
  environment: DemoEnvironment;
  onEnvironment: (value: DemoEnvironment) => void;
  ownKey: boolean;
  onOwnKey: (value: boolean) => void;
  apiKey: string;
  onApiKey: (value: string) => void;
  confirmed: boolean;
  onConfirmed: (value: boolean) => void;
}) {
  const production = environment === "production";
  return (
    <>
      <div className="cx-req-ctx">
        <div aria-label="Môi trường" className="cx-seg" role="group">
          {DEMO_ENVIRONMENTS.map((name) => (
            <button
              aria-pressed={environment === name}
              key={name}
              onClick={() => onEnvironment(name)}
              type="button"
            >
              {demoEnvironmentName(name)}
            </button>
          ))}
        </div>
        {needsKey && !production && (
          <select
            aria-label="API key"
            onChange={(event) => onOwnKey(event.target.value === "own")}
            value={ownKey ? "own" : "default"}
          >
            <option value="default">Key mặc định của EduAI</option>
            <option value="own">Dán key Sandbox khác…</option>
          </select>
        )}
        <span className="cx-req-cost">
          {production ? "Tính phí như thật" : "Miễn phí"}
        </span>
      </div>
      {needsKey && (production || ownKey) && (
        <div className="cx-req-key">
          <input
            aria-describedby="pg-api-key-help"
            aria-label={
              production ? "API key Production" : "API key Sandbox của bạn"
            }
            autoComplete="off"
            className="cx-inp"
            id="pg-api-key"
            onChange={(event) => onApiKey(event.target.value)}
            placeholder={
              production
                ? "Dán API key Production: aihub_prod_…"
                : "Dán API key Sandbox: aihub_sandbox_…"
            }
            spellCheck={false}
            type="password"
            value={apiKey}
          />
          <p id="pg-api-key-help">
            Chỉ giữ trong trang này, không lưu và không ghi log.
          </p>
        </div>
      )}
      {production && (
        <label className="cx-pg-confirm">
          <input
            checked={confirmed}
            onChange={(event) => onConfirmed(event.target.checked)}
            type="checkbox"
          />
          Tôi hiểu request này chạy trên Production và có thể bị tính phí.
        </label>
      )}
    </>
  );
}
