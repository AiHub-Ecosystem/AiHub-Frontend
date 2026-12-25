/**
 * Proposed price table and credit rules from the EduAI Frontend BRD
 * (section 6, 2026-12-25). The prices are not approved, so only the local demo
 * Organization shows them (ADR-0027).
 */

/** About what one graded piece of work costs, in credits. */
export const CREDITS_PER_WRITING_TASK2 = 23;
const CREDITS_PER_SPEAKING_QUESTION = 29;
const CREDITS_PER_SPEAKING_PART = 14;
const CREDITS_PER_SPEAKING_SUMMARY = 20;
/** A full test: 12 questions, 3 Parts and the final summary. */
export const CREDITS_PER_SPEAKING_TEST =
  12 * CREDITS_PER_SPEAKING_QUESTION +
  3 * CREDITS_PER_SPEAKING_PART +
  CREDITS_PER_SPEAKING_SUMMARY;

/**
 * Estimated credits per call, rounded up (1 credit = 0.001 USD of AI cost).
 * Exercises and Speaking come from the `usage.cost` in the backend's captured
 * provider responses. Writing grading comes from `/v1` token counts, because
 * the `/v2` provider does not report usage yet. Speaking leaves out speech
 * recognition and pronunciation scoring, which the provider bills separately.
 */
export const CREDIT_COSTS: readonly {
  group: string;
  items: readonly { name: string; credits: string }[];
}[] = [
  {
    group: "Writing",
    items: [
      { name: "Chấm Task 1", credits: "21" },
      { name: "Chấm Task 2", credits: `${CREDITS_PER_WRITING_TASK2}` },
      { name: "Tạo bài tập ngắn", credits: "4–8" },
      { name: "Tạo bài viết dài", credits: "4" },
      { name: "Chấm một câu bài tập", credits: "2" },
    ],
  },
  {
    group: "Speaking",
    items: [
      { name: "Chấm một câu", credits: `${CREDITS_PER_SPEAKING_QUESTION}` },
      { name: "Tổng hợp một Part", credits: `${CREDITS_PER_SPEAKING_PART}` },
      {
        name: "Tổng hợp cả bài thi",
        credits: `${CREDITS_PER_SPEAKING_SUMMARY}`,
      },
    ],
  },
];

export type BillingItem = {
  id: "trial" | "starter" | "growth" | "scale" | "extra";
  name: string;
  price_vnd: number;
  credits: number;
  /** `once` buys credits on top of the current plan. */
  billed: "free" | "monthly" | "once";
};

export const BILLING_ITEMS: readonly BillingItem[] = [
  {
    id: "trial",
    name: "Dùng thử",
    price_vnd: 0,
    credits: 1_000,
    billed: "free",
  },
  {
    id: "starter",
    name: "Starter",
    price_vnd: 1_990_000,
    credits: 25_000,
    billed: "monthly",
  },
  {
    id: "growth",
    name: "Growth",
    price_vnd: 6_990_000,
    credits: 100_000,
    billed: "monthly",
  },
  {
    id: "scale",
    name: "Scale",
    price_vnd: 19_900_000,
    credits: 330_000,
    billed: "monthly",
  },
  {
    id: "extra",
    name: "Mua thêm",
    price_vnd: 900_000,
    credits: 10_000,
    billed: "once",
  },
];

/** Whole Writing Task 2 essays that `credits` pays for. */
export function writingTask2Equivalent(credits: number) {
  return Math.floor(credits / CREDITS_PER_WRITING_TASK2);
}
