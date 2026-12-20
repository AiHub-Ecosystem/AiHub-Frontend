/**
 * Shapes of the asynchronous Writing grader API (`/v2/jobs`, `/v2/overrides`,
 * `/v2/quality/agreement`). These endpoints are not in the pinned EduAI
 * contract (`data/aihub-contract/openapi.json`) yet, so nothing in the BFF
 * calls them; the Console serves preview data in these shapes instead.
 * See docs/adr/0027-console-preview-data-for-unpinned-endpoints.md.
 */

export type WritingTask = "task1" | "task2";

/** Task 1 grades Task Achievement, Task 2 grades Task Response. */
export type FirstWritingCriterion = "task_achievement" | "task_response";

export type WritingCriterion =
  | FirstWritingCriterion
  | "coherence_cohesion"
  | "lexical_resource"
  | "grammatical_range_accuracy";

/**
 * Keys of an agreement report's `match_rate`. Task 1 and Task 2 share one
 * slot for the first criterion, reported under `task_response` (TR/TA).
 */
export const AGREEMENT_KEYS = [
  "overall",
  "task_response",
  "coherence_cohesion",
  "lexical_resource",
  "grammatical_range_accuracy",
] as const;

export type AgreementKey = (typeof AGREEMENT_KEYS)[number];

export const AGREEMENT_KEY_LABELS: Record<AgreementKey, string> = {
  overall: "Overall",
  task_response: "TR/TA",
  coherence_cohesion: "CC",
  lexical_resource: "LR",
  grammatical_range_accuracy: "GRA",
};

export function firstCriterionFor(task: WritingTask): FirstWritingCriterion {
  return task === "task1" ? "task_achievement" : "task_response";
}

export const REVIEW_REASONS = [
  "essay_too_short",
  "criteria_spread_high",
  "possible_off_topic",
  "parsing_error",
  "low_confidence",
] as const;

export type ReviewReason = (typeof REVIEW_REASONS)[number];

export const REVIEW_REASON_LABELS: Record<ReviewReason, string> = {
  essay_too_short: "Bài quá ngắn",
  criteria_spread_high: "Band các tiêu chí chênh lệch lớn",
  possible_off_topic: "Có thể lạc đề",
  parsing_error: "Lỗi đọc kết quả mô hình",
  low_confidence: "Độ tin cậy thấp",
};

export type GradingJobStatus = "queued" | "processing" | "succeeded" | "failed";

export type CriterionResult = {
  band: number;
  strengths: string[];
  band_reason: string;
};

export type WritingJobResult = {
  overall_band: number;
  criteria: Partial<Record<WritingCriterion, CriterionResult>>;
  paragraph_comments: {
    paragraph_index: number;
    criterion: WritingCriterion;
    quote: string;
    comment: string;
    suggestion: string;
    error_code: string;
  }[];
  weaknesses: {
    skill: "writing";
    criterion: WritingCriterion;
    sub_skill: string;
    code: string;
    label_vi: string;
    count: number;
  }[];
  confidence: number;
  needs_review: boolean;
  review_reasons: ReviewReason[];
  pii_redacted: boolean;
};

/** One row of `GET /v2/jobs?needs_review=true`. */
export type GradingJobSummary = {
  job_id: string;
  status: GradingJobStatus;
  task: WritingTask;
  created_at: string;
  completed_at: string | null;
  overall_band: number | null;
  confidence: number | null;
  needs_review: boolean;
  review_reasons: ReviewReason[];
};

/** One sample (teacher overrides or the fixed eval set) of an agreement report. */
export type AgreementSample = {
  n: number;
  match_rate: Record<AgreementKey, number | null>;
  passes_december_target: boolean;
  passes_release: boolean;
};

export type AgreementGates = { december_target: number; release: number };

/** `GET /v2/quality/agreement`. */
export type AgreementReport = {
  tolerance: number;
  gates: AgreementGates;
  overrides: AgreementSample;
  eval_set: AgreementSample;
};

export type WebhookEvent = "job.succeeded" | "job.failed";

/** Headers the grader sends with every webhook delivery. */
export const WEBHOOK_HEADERS = {
  event: "X-EduAI-Event",
  delivery: "X-EduAI-Delivery",
  signature: "X-EduAI-Signature",
} as const;

/** Delivery attempts and their backoff before each retry, in seconds. */
export const WEBHOOK_RETRY_BACKOFF_SECONDS = [1, 2, 4] as const;
