"use client";

import Link from "next/link";
import { useCallback, useMemo, useState, type FormEvent } from "react";
import { organizationBase } from "@/components/console/console-nav";
import { LogDetail, logTone } from "@/components/console/log-detail";
import {
  OrganizationPreviewFrame,
  useOrganizationPreview,
} from "@/components/console/organization-preview";
import { REFRESH_EVENT } from "@/components/console/use-dpop-json";
import {
  DEFAULT_LOG_FILTERS,
  endpointLabel,
  filterLogs,
  findRequestId,
  logDuration,
  type LogFilters,
  type RequestLog,
  type RequestLogPage,
} from "@/lib/request-log";
import { readSandboxCalls } from "@/lib/sandbox-calls";
import {
  isSandboxOrganization,
  SANDBOX_ORGANIZATION_ID,
} from "@/lib/sandbox-organization";

const PAGE_SIZE = 20;
const SEARCH_HINT = "Tìm theo ID sẽ bỏ qua các bộ lọc bên dưới.";
const unique = (values: string[]) => [...new Set(values)].sort();

export function LogsBody({
  organizationId,
  requestId,
}: {
  organizationId: string;
  /** A request to open first, from a link to it. */
  requestId: string | null;
}) {
  const state = useOrganizationPreview<RequestLogPage>(
    organizationId,
    () => true,
    "request-logs"
  );
  return (
    <OrganizationPreviewFrame
      description="Từng request đã xác thực bằng API key của Organization. Log không chứa nội dung bài viết, audio hay response."
      section="logs"
      state={state}
      title="Logs"
      unavailable={
        <section className="cx-card">
          <h2>Chưa có dữ liệu log</h2>
          <p className="cx-sub">
            Console chưa đọc được log request của Organization. Khi dữ liệu sẵn
            sàng, bạn có thể tìm từng request theo <code>request_id</code> ở
            đây. Trong lúc chờ, hãy lưu <code>request_id</code> của mỗi lần gọi
            để EduAI tra giúp khi cần.
          </p>
          <p style={{ marginTop: 14 }}>
            <Link
              className="cx-btn"
              href={`${organizationBase(SANDBOX_ORGANIZATION_ID)}/logs`}
            >
              Xem trang Logs với dữ liệu mẫu
            </Link>
          </p>
        </section>
      }
      wide
    >
      {(page) => (
        <LogsExplorer
          initialRequestId={requestId}
          organizationId={organizationId}
          page={page}
        />
      )}
    </OrganizationPreviewFrame>
  );
}

function FilterSelect({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: [value: string, label: string][];
  onChange: (value: string) => void;
}) {
  return (
    <label htmlFor={`log-${id}`}>
      {label}
      <select
        className="cx-inp"
        id={`log-${id}`}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function LogFilterBar({
  logs,
  filters,
  onChange,
}: {
  logs: RequestLog[];
  filters: LogFilters;
  onChange: (next: LogFilters) => void;
}) {
  const set = (patch: Partial<LogFilters>) =>
    onChange({ ...filters, ...patch });
  const all = (values: string[]): [string, string][] => [
    ["", "Tất cả"],
    ...unique(values).map((value): [string, string] => [value, value]),
  ];
  const changed = Object.entries(DEFAULT_LOG_FILTERS).some(
    ([name, value]) => filters[name as keyof LogFilters] !== value
  );
  return (
    <div className="cx-log-filters">
      <FilterSelect
        id="hours"
        label="Thời gian"
        onChange={(value) => set({ hours: Number(value) })}
        options={[
          ["1", "1 giờ qua"],
          ["24", "24 giờ qua"],
          ["168", "7 ngày qua"],
        ]}
        value={String(filters.hours)}
      />
      <FilterSelect
        id="environment"
        label="Môi trường"
        onChange={(value) =>
          set({ environment: value as LogFilters["environment"] })
        }
        options={[
          ["", "Tất cả"],
          ["production", "Production"],
          ["sandbox", "Sandbox"],
        ]}
        value={filters.environment}
      />
      <FilterSelect
        id="result"
        label="Kết quả"
        onChange={(value) => set({ result: value as LogFilters["result"] })}
        options={[
          ["", "Tất cả"],
          ["ok", "Thành công"],
          ["error", "Mọi lỗi"],
          ["4xx", "Lỗi 4xx (phía bạn)"],
          ["5xx", "Lỗi 5xx (phía EduAI)"],
        ]}
        value={filters.result}
      />
      <FilterSelect
        id="code"
        label="Mã lỗi"
        onChange={(errorCode) => set({ errorCode })}
        options={all(logs.flatMap((log) => log.error_code ?? []))}
        value={filters.errorCode}
      />
      <FilterSelect
        id="endpoint"
        label="Endpoint"
        onChange={(endpoint) => set({ endpoint })}
        options={all(logs.map(endpointLabel))}
        value={filters.endpoint}
      />
      <FilterSelect
        id="key"
        label="API key"
        onChange={(apiKey) => set({ apiKey })}
        options={all(logs.map((log) => log.api_key_name))}
        value={filters.apiKey}
      />
      {changed && (
        <button
          className="cx-btn cx-btn--sm"
          onClick={() => onChange(DEFAULT_LOG_FILTERS)}
          type="button"
        >
          Xoá bộ lọc
        </button>
      )}
    </div>
  );
}

function shownTime(iso: string, now: number) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("vi-VN");
  return date.toDateString() === new Date(now).toDateString()
    ? time
    : `${date.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })} ${time}`;
}

function LogTable({
  logs,
  now,
  selectedId,
  onSelect,
}: {
  logs: RequestLog[];
  now: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="cx-tscroll">
      <table className="cx-tbl cx-log-tbl">
        <thead>
          <tr>
            <th scope="col">Kết quả</th>
            <th scope="col">Thời gian</th>
            <th scope="col">Endpoint</th>
            <th className="cx-r" scope="col">
              Độ trễ
            </th>
            <th className="cx-log-key" scope="col">
              API key
            </th>
            <th scope="col">request_id</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((log) => (
            <tr
              className={log.request_id === selectedId ? "is-on" : undefined}
              key={log.request_id}
              onClick={() => onSelect(log.request_id)}
            >
              <td className="cx-log-st">
                <span
                  className={`cx-pill cx-pill--plain ${logTone(log.status)}`}
                >
                  {log.status}
                </span>
              </td>
              <td className="cx-log-tm">{shownTime(log.created_at, now)}</td>
              <td className="cx-log-ep">
                <code>
                  {log.method} {log.path.replace("/v2/ielts", "")}
                </code>
                {log.error_code && (
                  <span className="cx-log-code">{log.error_code}</span>
                )}
              </td>
              <td className="cx-r cx-num">{logDuration(log.total_ms)}</td>
              <td className="cx-log-key">
                {log.api_key_name}
                {log.environment === "sandbox" && (
                  <>
                    {" "}
                    <span className="cx-pill cx-pill--plain">Sandbox</span>
                  </>
                )}
              </td>
              <td className="cx-log-rid">
                <button
                  aria-label={`Xem chi tiết ${log.request_id}`}
                  data-log={log.request_id}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelect(log.request_id);
                  }}
                  type="button"
                >
                  {log.request_id.slice(0, 8)}…{log.request_id.slice(-6)}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NotFound({ requestId }: { requestId: string }) {
  return (
    <div className="cx-log-empty">
      <h2>Không tìm thấy request này</h2>
      <p>
        <code>{requestId}</code>
      </p>
      <ul>
        <li>
          Request bị 401 không có trong log: hãy kiểm tra header{" "}
          <code>X-API-Key</code>.
        </li>
        <li>Request thuộc Organization khác: đổi Organization ở góc trên.</li>
        <li>Request vừa gọi: chờ một chút rồi tìm lại.</li>
      </ul>
    </div>
  );
}

function LogsExplorer({
  page,
  organizationId,
  initialRequestId,
}: {
  page: RequestLogPage;
  organizationId: string;
  initialRequestId: string | null;
}) {
  // Rendered only after the rows load, so this never runs on the server.
  const [ownCalls] = useState(() =>
    isSandboxOrganization(organizationId) ? readSandboxCalls() : []
  );
  const logs = useMemo(
    () =>
      [...ownCalls, ...page.logs].sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
      ),
    [ownCalls, page.logs]
  );
  const now = Math.max(
    Date.parse(page.generated_at),
    logs.length ? Date.parse(logs[0].created_at) : 0
  );
  const [query, setQuery] = useState(initialRequestId ?? "");
  const [searchedId, setSearchedId] = useState(initialRequestId);
  const [invalid, setInvalid] = useState(false);
  const [filters, setFilters] = useState(DEFAULT_LOG_FILTERS);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState(initialRequestId);

  const matches = searchedId
    ? logs.filter((log) => log.request_id === searchedId)
    : filterLogs(logs, filters, now);
  const selected = logs.find((log) => log.request_id === selectedId);
  const errors = matches.filter((log) => log.status >= 400).length;

  function applyFilters(next: LogFilters) {
    setFilters(next);
    setLimit(PAGE_SIZE);
    setSelectedId(null);
  }

  function clearSearch() {
    setQuery("");
    setSearchedId(null);
    setSelectedId(null);
    setInvalid(false);
  }

  function search(event: FormEvent) {
    event.preventDefault();
    if (!query.trim()) return clearSearch();
    const id = findRequestId(query);
    setInvalid(!id);
    if (!id) return;
    setQuery(id);
    setSearchedId(id);
    setSelectedId(id);
  }

  const close = useCallback(() => {
    setSelectedId((id) => {
      // Back to the row it came from, for keyboard and screen-reader users.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-log="${id}"]`)?.focus()
      );
      return null;
    });
  }, []);

  return (
    <>
      <form className="cx-log-search" onSubmit={search} role="search">
        <input
          aria-describedby="log-search-note"
          aria-invalid={invalid ? true : undefined}
          aria-label="Tìm theo request_id"
          autoComplete="off"
          className="cx-inp"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Dán request_id (req_…) hoặc cả đoạn JSON lỗi"
          spellCheck={false}
          value={query}
        />
        <button className="cx-btn cx-btn--p" type="submit">
          Tìm
        </button>
        {(searchedId || invalid) && (
          <button className="cx-btn" onClick={clearSearch} type="button">
            Xoá
          </button>
        )}
      </form>
      <p
        className={invalid ? "cx-param-err" : "cx-src"}
        id="log-search-note"
        role="status"
      >
        {invalid
          ? "request_id gồm req_ và 26 ký tự. Lấy ở meta.request_id khi thành công hoặc error.request_id khi lỗi."
          : searchedId
            ? matches.length
              ? "Đã tìm thấy 1 request."
              : "Không tìm thấy."
            : SEARCH_HINT}
      </p>

      {!searchedId && (
        <>
          <LogFilterBar filters={filters} logs={logs} onChange={applyFilters} />
          <div className="cx-log-count">
            <span aria-live="polite">
              {matches.length} request · {errors} lỗi
            </span>
            <span className="cx-pg-row">
              Cập nhật {new Date(page.generated_at).toLocaleTimeString("vi-VN")}
              <button
                className="cx-btn cx-btn--sm"
                onClick={() => window.dispatchEvent(new Event(REFRESH_EVENT))}
                type="button"
              >
                Làm mới
              </button>
            </span>
          </div>
        </>
      )}

      <div className={selected ? "cx-log-layout is-open" : "cx-log-layout"}>
        <section aria-label="Danh sách request" className="cx-panel">
          {matches.length ? (
            <>
              <LogTable
                logs={matches.slice(0, limit)}
                now={now}
                onSelect={setSelectedId}
                selectedId={selectedId}
              />
              {matches.length > limit && (
                <p className="cx-log-more">
                  <button
                    className="cx-btn cx-btn--sm"
                    onClick={() => setLimit(limit + PAGE_SIZE)}
                    type="button"
                  >
                    Tải thêm (còn {matches.length - limit})
                  </button>
                </p>
              )}
            </>
          ) : searchedId ? (
            <NotFound requestId={searchedId} />
          ) : logs.length ? (
            <div className="cx-log-empty">
              <h2>Không có request khớp bộ lọc</h2>
              <p>Thử mở rộng khoảng thời gian hoặc bỏ bớt điều kiện.</p>
            </div>
          ) : (
            <div className="cx-log-empty">
              <h2>Chưa có request nào</h2>
              <p>
                Request xuất hiện ở đây sau khi bạn gọi API bằng key của
                Organization. Request bị 401 không có trong log vì EduAI chưa
                xác định được Organization.
              </p>
            </div>
          )}
        </section>
        {selected && (
          <LogDetail
            log={selected}
            onClose={close}
            onSameErrors={() => {
              setQuery("");
              setSearchedId(null);
              applyFilters({
                ...DEFAULT_LOG_FILTERS,
                errorCode: selected.error_code ?? "",
              });
            }}
            organizationId={organizationId}
            sameErrors={
              selected.error_code
                ? filterLogs(
                    logs,
                    {
                      ...DEFAULT_LOG_FILTERS,
                      errorCode: selected.error_code,
                    },
                    now
                  ).length
                : 0
            }
          />
        )}
      </div>
    </>
  );
}
