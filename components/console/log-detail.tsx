"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { organizationBase } from "@/components/console/console-nav";
import { CopyButton } from "@/components/console/copy-button";
import { CATALOG_GROUPS, catalogPath } from "@/data/console-catalog";
import { errorGuide } from "@/data/error-guide";
import { demoEnvironmentName } from "@/lib/demo-environments";
import {
  endpointLabel,
  logDuration,
  supportText,
  type RequestLog,
} from "@/lib/request-log";

export function logTone(status: number) {
  if (status < 400) return "cx-pill--soft-ok";
  return status < 500 ? "cx-pill--warn" : "cx-pill--err";
}

function catalogEntry(log: RequestLog) {
  for (const page of CATALOG_GROUPS.flatMap((group) => group.pages)) {
    const endpoint = page.endpoints.find(
      (item) => item.method === log.method && item.path === log.path
    );
    if (endpoint) return { page, endpoint };
  }
  return null;
}

function quotaNote(log: RequestLog) {
  if (log.environment === "sandbox") return "Không, vì là Sandbox";
  if (log.billable) return "1 lượt";
  return log.error_code ? "Không, vì request lỗi" : "Không";
}

function Timing({ log }: { log: RequestLog }) {
  return (
    <div>
      <h3 className="cx-log-h">Thời gian xử lý: {logDuration(log.total_ms)}</h3>
      {log.ai_ms === null ? (
        <p className="cx-sub">
          {log.method === "GET"
            ? "Endpoint này không gọi AI."
            : log.status >= 400
              ? "Request bị từ chối trước khi tới bước AI."
              : "Không có số liệu riêng cho bước AI."}
        </p>
      ) : (
        <>
          <div aria-hidden="true" className="cx-log-bar">
            <i style={{ width: `${(log.ai_ms / log.total_ms) * 100}%` }} />
          </div>
          <dl className="cx-kv cx-log-kv">
            <dt>
              <i aria-hidden="true" className="cx-log-sq" />
              AI xử lý
            </dt>
            <dd>{logDuration(log.ai_ms)}</dd>
            <dt>
              <i aria-hidden="true" className="cx-log-sq cx-log-sq--rest" />
              Phần còn lại
            </dt>
            <dd>{logDuration(log.total_ms - log.ai_ms)}</dd>
          </dl>
        </>
      )}
    </div>
  );
}

/** One request: what happened, what to do, and what to send to support. */
export function LogDetail({
  log,
  organizationId,
  sameErrors,
  onSameErrors,
  onClose,
}: {
  log: RequestLog;
  organizationId: string;
  /** Requests with the same error code in the last 24 hours. */
  sameErrors: number;
  onSameErrors: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [log.request_id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // ⌘K opens a dialog over this page; its Escape is not for the panel.
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("[role=dialog]")
      )
        onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const guide = errorGuide(log.error_code);
  const entry = catalogEntry(log);
  const replays = entry?.endpoint.params.some(
    (param) => param.name === "Idempotency-Key"
  );
  return (
    <aside
      aria-label="Chi tiết request"
      className="cx-panel cx-log-detail"
      ref={ref}
      tabIndex={-1}
    >
      <div className="cx-panel-h">
        <span className={`cx-pill cx-pill--plain ${logTone(log.status)}`}>
          {log.status} {log.error_code ?? "Thành công"}
        </span>
        <button
          aria-label="Đóng chi tiết"
          className="cx-btn cx-btn--sm"
          onClick={onClose}
          type="button"
        >
          Đóng
        </button>
      </div>
      <div className="cx-log-body">
        <h2 className="cx-pg-path">{endpointLabel(log)}</h2>
        <div className="cx-log-id">
          <code>{log.request_id}</code>
          <CopyButton text={log.request_id} />
        </div>
        {guide ? (
          <div
            className={`cx-log-fix cx-pill--${guide.side === "caller" ? "warn" : "err"}`}
          >
            <p>
              <b>
                {guide.side === "caller"
                  ? "Cần sửa phía bạn."
                  : "Lỗi phía EduAI."}
              </b>{" "}
              {guide.summary}
            </p>
            <p>
              <b>Cách xử lý:</b> {guide.fix}
              {guide.side === "eduai" &&
                replays &&
                " Khi thử lại, giữ nguyên Idempotency-Key cũ."}
            </p>
          </div>
        ) : (
          log.status >= 400 && (
            <p className="cx-alert">
              Chưa có hướng dẫn riêng cho mã này. Gửi thông tin bên dưới cho
              EduAI nếu lỗi lặp lại.
            </p>
          )
        )}
        <dl className="cx-kv cx-log-kv">
          <dt>Thời gian</dt>
          <dd>{new Date(log.created_at).toLocaleString("vi-VN")}</dd>
          <dt>Môi trường</dt>
          <dd>{demoEnvironmentName(log.environment)}</dd>
          <dt>API key</dt>
          <dd>{log.api_key_name}</dd>
          <dt>Tính vào hạn mức</dt>
          <dd>{quotaNote(log)}</dd>
        </dl>
        <Timing log={log} />
        {sameErrors > 1 && (
          <p className="cx-pg-row">
            <span>{sameErrors} request cùng lỗi trong 24 giờ qua.</span>
            <button
              className="cx-btn cx-btn--sm"
              onClick={onSameErrors}
              type="button"
            >
              Xem tất cả
            </button>
          </p>
        )}
        <div className="cx-pg-row">
          {log.error_code && (
            <Link className="cx-btn cx-btn--sm" href="/docs#do-tin-cay">
              Xem tài liệu lỗi
            </Link>
          )}
          {entry && (
            <Link
              className="cx-btn cx-btn--sm"
              href={`${catalogPath(organizationBase(organizationId), entry.page.group, entry.page.skill)}?endpoint=${entry.endpoint.id}`}
            >
              Gọi thử endpoint này
            </Link>
          )}
          <CopyButton
            label="Copy thông tin gửi hỗ trợ"
            text={supportText(log)}
          />
        </div>
        <p className="cx-src">
          Log không chứa nội dung request và response. Hãy tự ghi lại ở hệ thống
          của bạn nếu cần.
        </p>
      </div>
    </aside>
  );
}
