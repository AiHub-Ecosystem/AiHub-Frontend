import {
  demoEnvironmentName,
  type DemoEnvironment,
} from "@/lib/demo-environments";

/**
 * One authenticated API request, as the Logs page shows it. It never holds
 * request or response content: EduAI does not record that.
 */
export type RequestLog = {
  request_id: string;
  /** When EduAI received it, ISO 8601. */
  created_at: string;
  method: "GET" | "POST";
  path: string;
  status: number;
  error_code: string | null;
  environment: DemoEnvironment;
  api_key_name: string;
  total_ms: number;
  /** Time spent in the AI step, or null when the request never reached it. */
  ai_ms: number | null;
  billable: boolean;
};

export type RequestLogPage = { generated_at: string; logs: RequestLog[] };

const REQUEST_ID = /req_[0-9A-HJKMNP-TV-Z]{26}(?![0-9A-Za-z])/iu;

/** The request ID in pasted text, which may be a whole error response. */
export function findRequestId(text: string): string | null {
  const match = REQUEST_ID.exec(text);
  return match ? `req_${match[0].slice(4).toUpperCase()}` : null;
}

export type LogFilters = {
  hours: number;
  environment: "" | DemoEnvironment;
  result: "" | "ok" | "error" | "4xx" | "5xx";
  errorCode: string;
  endpoint: string;
  apiKey: string;
};

export const DEFAULT_LOG_FILTERS: LogFilters = {
  hours: 24,
  environment: "",
  result: "",
  errorCode: "",
  endpoint: "",
  apiKey: "",
};

export const endpointLabel = (log: Pick<RequestLog, "method" | "path">) =>
  `${log.method} ${log.path}`;

function hasResult(status: number, result: LogFilters["result"]) {
  if (result === "ok") return status < 400;
  if (result === "error") return status >= 400;
  if (result === "4xx") return status >= 400 && status < 500;
  if (result === "5xx") return status >= 500;
  return true;
}

export function filterLogs(
  logs: RequestLog[],
  filters: LogFilters,
  now: number
): RequestLog[] {
  const since = now - filters.hours * 3_600_000;
  return logs.filter(
    (log) =>
      Date.parse(log.created_at) >= since &&
      (!filters.environment || log.environment === filters.environment) &&
      hasResult(log.status, filters.result) &&
      (!filters.errorCode || log.error_code === filters.errorCode) &&
      (!filters.endpoint || endpointLabel(log) === filters.endpoint) &&
      (!filters.apiKey || log.api_key_name === filters.apiKey)
  );
}

export function logDuration(ms: number) {
  return ms < 1000
    ? `${ms} ms`
    : `${(ms / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} s`;
}

/** What EduAI support needs to find one request. */
export function supportText(log: RequestLog): string {
  return [
    `request_id: ${log.request_id}`,
    `Thời gian: ${log.created_at}`,
    `Endpoint: ${endpointLabel(log)}`,
    `Môi trường: ${demoEnvironmentName(log.environment)}`,
    `Kết quả: ${log.status}${log.error_code ? ` ${log.error_code}` : ""}`,
    `Độ trễ: ${log.total_ms} ms`,
  ].join("\n");
}
