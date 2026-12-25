import { beforeEach, describe, expect, it, vi } from "vitest";
import { sandboxRequestLogs } from "@/data/request-log-samples";
import {
  DEFAULT_LOG_FILTERS,
  filterLogs,
  findRequestId,
  supportText,
} from "@/lib/request-log";
import { readSandboxCalls, rememberSandboxCall } from "@/lib/sandbox-calls";

const ID = "req_01MA8YF8R032H8YJP4QWQQZ995";
const { generated_at, logs } = sandboxRequestLogs(
  new Date("2026-12-26T02:14:00Z")
);
const now = Date.parse(generated_at);

describe("findRequestId", () => {
  it("finds the ID in a pasted error response, in any case", () => {
    expect(findRequestId(`{"error":{"request_id":"${ID}"}}`)).toBe(ID);
    expect(findRequestId(` ${ID.toLowerCase()} `)).toBe(ID);
  });

  it("refuses an ID that is cut short, too long or misspelt", () => {
    for (const text of ["", "req_123", ID.slice(0, -1), `${ID}A`, "task_1"])
      expect(findRequestId(text), text).toBeNull();
  });
});

describe("sample logs", () => {
  it("are the same for ten minutes, so an ID can be searched again", () => {
    expect(sandboxRequestLogs(new Date("2026-12-26T02:19:59Z")).logs).toEqual(
      logs
    );
  });

  it("use unique IDs in the contract's shape", () => {
    expect(new Set(logs.map((log) => log.request_id)).size).toBe(logs.length);
    for (const log of logs)
      expect(findRequestId(log.request_id)).not.toBeNull();
  });

  it("never bill a refused or Sandbox request, and never show a 401", () => {
    for (const log of logs) {
      expect(log.status).not.toBe(401);
      if (log.billable) {
        expect(log.status).toBe(200);
        expect(log.environment).toBe("production");
      }
      expect(log.ai_ms ?? 0).toBeLessThan(log.total_ms);
    }
  });
});

describe("filterLogs", () => {
  const filter = (patch: Partial<typeof DEFAULT_LOG_FILTERS>) =>
    filterLogs(logs, { ...DEFAULT_LOG_FILTERS, ...patch }, now);

  it("keeps the chosen time range", () => {
    expect(filter({ hours: 1 }).length).toBeLessThan(
      filter({ hours: 168 }).length
    );
    for (const log of filter({ hours: 1 }))
      expect(now - Date.parse(log.created_at)).toBeLessThanOrEqual(3_600_000);
  });

  it("separates the caller's errors from EduAI's", () => {
    const all = filter({ hours: 168 });
    const errors = filter({ hours: 168, result: "error" });
    const ours = filter({ hours: 168, result: "5xx" });
    const theirs = filter({ hours: 168, result: "4xx" });
    expect(ours.every((log) => log.status >= 500)).toBe(true);
    expect(theirs.every((log) => log.status < 500)).toBe(true);
    expect(ours.length + theirs.length).toBe(errors.length);
    expect(errors.length + filter({ hours: 168, result: "ok" }).length).toBe(
      all.length
    );
  });

  it("combines filters", () => {
    const rows = filter({
      errorCode: "RATE_LIMITED",
      environment: "production",
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.every(
        (log) =>
          log.error_code === "RATE_LIMITED" && log.environment === "production"
      )
    ).toBe(true);
  });
});

describe("supportText", () => {
  it("carries what support needs to find the request", () => {
    const text = supportText(logs[0]);
    expect(text).toContain(logs[0].request_id);
    expect(text).toContain("504 AI_SERVICE_TIMEOUT");
    expect(text).toContain(logs[0].created_at);
  });
});

describe("Sandbox calls", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
  });

  it("keeps the newest calls first, and only so many", () => {
    for (let index = 0; index < 60; index += 1)
      rememberSandboxCall({ ...logs[0], request_id: `call-${index}` });
    const calls = readSandboxCalls();
    expect(calls).toHaveLength(50);
    expect(calls[0].request_id).toBe("call-59");
  });

  it("does not break the Playground when storage is off", () => {
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => rememberSandboxCall(logs[0])).not.toThrow();
    expect(readSandboxCalls()).toEqual([]);
  });
});
