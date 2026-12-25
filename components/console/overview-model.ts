import type { OrganizationUsage } from "@/data/console-preview";
import {
  canManageApiKeys,
  canManageBilling,
  type OrganizationMembership,
} from "@/lib/organizations";
import { isSandboxOrganization } from "@/lib/sandbox-organization";

export type OverviewStats = {
  today: number;
  /** Today against the mean of the 7 days before it; null without them. */
  changePercent: number | null;
  p90LatencyMs: number;
  errors: number;
  errorRatePercent: number;
};

export function overviewStats(usage: OrganizationUsage): OverviewStats {
  const days = usage.daily.map((day) => day.calls);
  const today = days.at(-1) ?? 0;
  const previous = days.slice(-8, -1);
  const mean =
    previous.length === 7
      ? previous.reduce((sum, calls) => sum + calls, 0) / 7
      : 0;
  const calls = usage.by_endpoint.reduce((sum, row) => sum + row.calls, 0);
  const errors = usage.by_endpoint.reduce((sum, row) => sum + row.errors, 0);
  return {
    today,
    changePercent:
      mean > 0 ? Math.round(((today - mean) / mean) * 1000) / 10 : null,
    p90LatencyMs: Math.max(
      0,
      ...usage.by_endpoint.map((row) => row.p90_latency_ms)
    ),
    errors,
    errorRatePercent:
      calls > 0 ? Math.round((errors / calls) * 10_000) / 100 : 0,
  };
}

export type QuickstartStep = {
  title: string;
  hint?: string;
  done: boolean;
  /**
   * For a step the caller can take: a path under the Organization's base, or
   * a Console path of its own when it starts with /console.
   */
  action?: { label: string; path: string };
};

/**
 * The first-call checklist. Only facts the Console can read are ticked; a
 * step it cannot observe (a first call, a top-up) stays open with a link.
 */
export function quickstartSteps(
  organization: OrganizationMembership,
  activeKeyCount: number | null
): QuickstartStep[] {
  if (isSandboxOrganization(organization.id))
    return [
      { title: "Tạo tài khoản, có sẵn Sandbox", done: true },
      { title: "Có sẵn một API key", done: true },
      {
        title: "Gọi thử trên Playground",
        hint: "Trả dữ liệu mẫu, miễn phí, không giới hạn lượt.",
        done: false,
        action: { label: "Mở", path: "/playground" },
      },
      {
        title: "Tạo Organization production",
        hint: "Để tạo key gọi API thật.",
        done: false,
        action: { label: "Tạo", path: "/console/orgs" },
      },
    ];
  const manageKeys = canManageApiKeys(organization);
  const owner = organization.membershipRole === "owner";
  return [
    { title: "Tạo tài khoản và Organization", done: true },
    {
      title: "Tạo API key đầu tiên",
      hint: manageKeys ? undefined : "Owner hoặc admin tạo key.",
      done: (activeKeyCount ?? 0) > 0,
      action: manageKeys ? { label: "Tạo", path: "/api-keys" } : undefined,
    },
    {
      title: "Xác thực từng học viên (nâng cao, không bắt buộc)",
      hint: "Chỉ cần khi bạn muốn EduAI xác minh học viên bằng chữ ký. Nằm trong Cài đặt.",
      done: organization.identityConfigured === true,
      action: owner ? { label: "Cài đặt", path: "/settings" } : undefined,
    },
    {
      title: "Gọi thử trên Playground",
      hint: "Lệnh cURL dựng sẵn cho key của bạn.",
      done: false,
      action: manageKeys ? { label: "Mở", path: "/playground" } : undefined,
    },
    {
      title: "Chọn gói để dùng Production",
      hint: "Gói cước chưa mở bán. Thử miễn phí trên Sandbox trước.",
      done: false,
      action: canManageBilling(organization)
        ? { label: "Xem", path: "/billing" }
        : undefined,
    },
  ];
}
