/**
 * Preview data for Console pages whose EduAI endpoints are not in the pinned
 * contract yet (usage, billing, webhooks, grading quality). Every value here
 * is illustrative: prices, bank details and counts are placeholders, and the
 * BFF labels each response `source: "preview"` so the UI says so.
 * Proposed endpoints: docs/adr/0027-console-preview-data-for-unpinned-endpoints.md.
 *
 * The daily usage shape and the delivery log reuse the Console prototype's
 * numbers (app/console/console-data.ts) so the prototype and the real Console
 * tell the same story.
 */
import { HOOKS, PAT, PIPE } from "@/app/console/console-data";
import { buildVietQrTransferMemo, RENEWAL_REMINDER_DAYS } from "@/lib/billing";
import type {
  AgreementReport,
  GradingJobSummary,
  WebhookEvent,
} from "@/lib/grader-contract";
import {
  AGREEMENT_GATES,
  AGREEMENT_TOLERANCE,
  agreementSample,
  type BandPair,
} from "@/lib/grading-quality";
import { SANDBOX_ORGANIZATION_MONTHLY_ALLOWANCE } from "@/lib/api-keys";

export const PREVIEW_SOURCE = "preview" as const;

const DAY_MS = 86_400_000;

function isoDate(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ usage */

export type UsageEndpointRow = {
  method: "GET" | "POST";
  path: string;
  calls: number;
  errors: number;
  p90_latency_ms: number;
};

export type OrganizationUsage = {
  period: { start: string; end: string };
  plan: { name: string; monthly_call_limit: number };
  used: number;
  daily: { date: string; calls: number }[];
  by_endpoint: UsageEndpointRow[];
};

const ENDPOINT_SHARES: Omit<UsageEndpointRow, "calls" | "errors">[] = [
  {
    method: "POST",
    path: "/v1/ielts/writing/task2/grade",
    p90_latency_ms: 41_800,
  },
  {
    method: "POST",
    path: "/v1/ielts/writing/task1/grade",
    p90_latency_ms: 44_200,
  },
  {
    method: "POST",
    path: "/v1/ielts/speaking/grading",
    p90_latency_ms: 18_900,
  },
  { method: "POST", path: "/v2/jobs/writing", p90_latency_ms: 52_000 },
];
const SHARE = [0.58, 0.22, 0.14, 0.06];
const ERROR_RATE = [0.004, 0.006, 0.011, 0.008];

export function previewUsage(now: Date): OrganizationUsage {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  );
  const daily = PAT.map((weight, index) => ({
    date: isoDate(today - (PAT.length - 1 - index) * DAY_MS),
    calls: Math.round(PIPE.grade.todayN * weight),
  }));
  const used = daily.reduce((sum, day) => sum + day.calls, 0);
  let assigned = 0;
  const by_endpoint = ENDPOINT_SHARES.map((row, index) => {
    const calls =
      index === ENDPOINT_SHARES.length - 1
        ? used - assigned
        : Math.round(used * SHARE[index]);
    assigned += calls;
    return { ...row, calls, errors: Math.round(calls * ERROR_RATE[index]) };
  });
  return {
    period: { start: daily[0].date, end: daily[daily.length - 1].date },
    plan: { name: "Growth", monthly_call_limit: 15_000 },
    used,
    daily,
    by_endpoint,
  };
}

/* ---------------------------------------------------------------- billing */

export type BillingPlan = {
  id: string;
  name: string;
  monthly_price_vnd: number;
  monthly_call_limit: number;
  overage_note: string;
};

export type Invoice = {
  id: string;
  issued_at: string;
  description: string;
  amount_vnd: number;
  status: "paid" | "pending";
};

export type BillingOverview = {
  plans: BillingPlan[];
  current_plan_id: string;
  renews_at: string;
  reminder_window_days: number;
  invoices: Invoice[];
};

export const PREVIEW_PLANS: BillingPlan[] = [
  {
    id: "sandbox",
    name: "Sandbox",
    monthly_price_vnd: 0,
    monthly_call_limit: SANDBOX_ORGANIZATION_MONTHLY_ALLOWANCE,
    overage_note: "Chỉ Writing trên Sandbox; hết lượt thì chờ tháng UTC sau.",
  },
  {
    id: "starter",
    name: "Starter",
    monthly_price_vnd: 1_990_000,
    monthly_call_limit: 2_000,
    overage_note: "Vượt hạn mức: EduAI trả 429 QUOTA_EXCEEDED.",
  },
  {
    id: "growth",
    name: "Growth",
    monthly_price_vnd: 6_990_000,
    monthly_call_limit: 15_000,
    overage_note: "Vượt hạn mức: EduAI trả 429 QUOTA_EXCEEDED.",
  },
  {
    id: "scale",
    name: "Scale",
    monthly_price_vnd: 19_900_000,
    monthly_call_limit: 60_000,
    overage_note: "Hạn mức cao hơn: liên hệ EduAI.",
  },
];

export function previewBilling(now: Date): BillingOverview {
  const today = now.getTime();
  return {
    plans: PREVIEW_PLANS,
    current_plan_id: "growth",
    // Inside the reminder window so the banner is visible in the preview.
    renews_at: new Date(today + 5 * DAY_MS).toISOString(),
    reminder_window_days: RENEWAL_REMINDER_DAYS,
    invoices: [
      {
        id: "INV-PREVIEW-0003",
        issued_at: new Date(today - 25 * DAY_MS).toISOString(),
        description: "Gói Growth — 1 tháng",
        amount_vnd: 6_990_000,
        status: "paid",
      },
      {
        id: "INV-PREVIEW-0002",
        issued_at: new Date(today - 55 * DAY_MS).toISOString(),
        description: "Nâng từ Starter lên Growth",
        amount_vnd: 5_000_000,
        status: "paid",
      },
      {
        id: "INV-PREVIEW-0001",
        issued_at: new Date(today - 86 * DAY_MS).toISOString(),
        description: "Gói Starter — 1 tháng",
        amount_vnd: 1_990_000,
        status: "paid",
      },
    ],
  };
}

export type TopUpInstructions = {
  method: "vietqr_bank_transfer";
  bank_name: string;
  bank_bin: string;
  account_number: string;
  account_name: string;
  amount_vnd: number;
  transfer_memo: string;
  expires_at: string;
};

export function previewTopUp(
  organizationId: string,
  amountVnd: number,
  now: Date,
  reference: string
): TopUpInstructions {
  return {
    method: "vietqr_bank_transfer",
    bank_name: "[Ngân hàng — chờ EduAI cung cấp]",
    bank_bin: "000000",
    account_number: "0000000000",
    account_name: "EduAI PREVIEW — KHONG CHUYEN TIEN",
    amount_vnd: amountVnd,
    transfer_memo: buildVietQrTransferMemo(organizationId, reference),
    expires_at: new Date(now.getTime() + DAY_MS).toISOString(),
  };
}

/* --------------------------------------------------------------- webhooks */

export type WebhookDelivery = {
  delivery_id: string;
  event: WebhookEvent;
  job_id: string;
  delivered_at: string;
  status_code: number | null;
  attempt: number;
  latency_ms: number | null;
};

export type WebhookEndpoint = {
  callback_url: string | null;
  events: WebhookEvent[];
  signing_secret_masked: string | null;
};

const PREVIEW_LATENCY = [212, 187, 3_004, 240];

export function previewWebhooks(now: Date): {
  endpoint: WebhookEndpoint;
  deliveries: WebhookDelivery[];
} {
  return {
    endpoint: {
      callback_url: "https://example.edu.vn/hooks/aihub",
      events: ["job.succeeded", "job.failed"],
      signing_secret_masked: "whsec_••••••••pr3v",
    },
    deliveries: HOOKS.map((hook, index) => ({
      delivery_id: `00000000-0000-4000-8000-00000000000${index + 1}`,
      event: hook.e.endsWith("failed") ? "job.failed" : "job.succeeded",
      job_id: hook.j,
      delivered_at: new Date(
        now.getTime() - (index + 1) * 7 * 60_000
      ).toISOString(),
      status_code: Number(hook.c),
      attempt: Number.parseInt(hook.n, 10),
      latency_ms: PREVIEW_LATENCY[index % PREVIEW_LATENCY.length],
    })),
  };
}

/* ---------------------------------------------------------------- quality */

/**
 * Deterministic band pairs: `diffs` cycles the teacher-minus-AI difference per
 * key, so the report is computed by the same code the backend numbers will be
 * checked against rather than typed in by hand.
 */
function bandPairs(count: number, diffs: Record<string, number[]>): BandPair[] {
  const keys = Object.keys(diffs);
  return Array.from({ length: count }, (_, index) => {
    const ai: Record<string, number> = {};
    const teacher: Record<string, number> = {};
    keys.forEach((key, keyIndex) => {
      const base = 5 + ((index + keyIndex) % 5) * 0.5;
      const cycle = diffs[key];
      ai[key] = base;
      teacher[key] = base + cycle[(index + keyIndex) % cycle.length];
    });
    return { ai, teacher };
  });
}

const OVERRIDE_DIFFS = {
  overall: [0, 0.5, 0, -0.5, 1, 0, 0, 0.5, -1, 0],
  task_response: [0, 0.5, -1, 0, 0.5, 0, 1, 0],
  coherence_cohesion: [0, -0.5, 0, 0.5, 0, -1, 0, 0, 0.5, 0],
  lexical_resource: [0.5, 0, -1, 0, 1, 0, -0.5],
  grammatical_range_accuracy: [0, 0, 0.5, -0.5, 0, 1, 0, 0, -1, 0, 0.5, 0],
};

const EVAL_DIFFS = {
  overall: [0, 0.5, 0, -0.5, 0, 0, 1, 0, 0.5, 0, -0.5, 0, 0, -1],
  task_response: [0, 0.5, 0, -1, 0, 0.5, 0, 0, -0.5, 0, 1],
  coherence_cohesion: [0, 0, -0.5, 0.5, 0, 1, 0, 0, -0.5, 0],
  lexical_resource: [0.5, 0, -1, 0, 0.5, 0, 0, -0.5, 1],
  grammatical_range_accuracy: [
    0, 0.5, 0, -0.5, 0, 0, 1, 0, 0, 0.5, 0, -0.5, 0, -1,
  ],
};

export function previewAgreementReport(): AgreementReport {
  return {
    tolerance: AGREEMENT_TOLERANCE,
    gates: AGREEMENT_GATES,
    overrides: agreementSample(bandPairs(48, OVERRIDE_DIFFS)),
    eval_set: agreementSample(bandPairs(100, EVAL_DIFFS)),
  };
}

export function previewReviewQueue(now: Date): GradingJobSummary[] {
  const at = (minutesAgo: number) =>
    new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  return [
    {
      job_id: "job_preview_7Q2M",
      status: "succeeded",
      task: "task2",
      created_at: at(12),
      completed_at: at(11),
      overall_band: 5,
      confidence: 0.41,
      needs_review: true,
      review_reasons: ["essay_too_short", "low_confidence"],
    },
    {
      job_id: "job_preview_8K1D",
      status: "succeeded",
      task: "task1",
      created_at: at(34),
      completed_at: at(33),
      overall_band: 6,
      confidence: 0.55,
      needs_review: true,
      review_reasons: ["criteria_spread_high", "low_confidence"],
    },
    {
      job_id: "job_preview_3ZPA",
      status: "succeeded",
      task: "task2",
      created_at: at(58),
      completed_at: at(57),
      overall_band: 4.5,
      confidence: 0.62,
      needs_review: true,
      review_reasons: ["possible_off_topic"],
    },
    {
      job_id: "job_preview_1BXE",
      status: "failed",
      task: "task2",
      created_at: at(95),
      completed_at: at(94),
      overall_band: null,
      confidence: null,
      needs_review: true,
      review_reasons: ["parsing_error"],
    },
  ];
}
