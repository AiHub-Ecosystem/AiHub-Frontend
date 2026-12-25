/**
 * Shapes for Console pages whose EduAI endpoints are not in the pinned contract
 * yet. There are no sample values here: a customer must never read an invented
 * count, plan or invoice as their own.
 * Proposed endpoints: docs/adr/0027-console-preview-data-for-unpinned-endpoints.md.
 */
import type { BillingItem } from "@/data/billing-plans";
import type { WebhookEvent } from "@/lib/grader-contract";

export const PREVIEW_SOURCE = "preview" as const;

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

/* ---------------------------------------------------------------- billing */

export type BillingPayment = {
  id: string;
  created_at: string;
  item_id: BillingItem["id"];
  /** As charged: a later price change must not rewrite history. */
  amount_vnd: number;
  credits: number;
  status: "confirmed" | "pending";
  /** VAT invoice of a confirmed payment; null until EduAI issues it. */
  invoice_url: string | null;
};

export type BillingOverview = {
  current_item_id: BillingItem["id"];
  renews_at: string;
  credit: { granted: number; used: number; used_last_7_days: number };
  payments: BillingPayment[];
};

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
