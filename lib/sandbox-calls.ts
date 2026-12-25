import type { RequestLog } from "@/lib/request-log";

/**
 * The Playground calls made in the Sandbox Organization, kept in this browser
 * tab so its Logs page can show them. Nothing upstream records them: Customer
 * Web answers those calls itself (ADR-0030).
 */
const STORAGE_KEY = "eduai:sandbox-calls";
const MAX_CALLS = 50;

export function readSandboxCalls(): RequestLog[] {
  try {
    const value: unknown = JSON.parse(
      sessionStorage.getItem(STORAGE_KEY) ?? "[]"
    );
    return Array.isArray(value) ? (value as RequestLog[]) : [];
  } catch {
    return [];
  }
}

export function rememberSandboxCall(call: RequestLog) {
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([call, ...readSandboxCalls()].slice(0, MAX_CALLS))
    );
  } catch {
    // Storage is off or full: the call still ran, only its log line is missing.
  }
}
