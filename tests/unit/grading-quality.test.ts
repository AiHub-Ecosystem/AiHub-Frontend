import { describe, expect, it } from "vitest";
import {
  agreementSample,
  formatRate,
  lowConfidenceQueue,
  matchRates,
  normalizeBands,
  passesGate,
  withinTolerance,
} from "@/lib/grading-quality";
import type { GradingJobSummary } from "@/lib/grader-contract";
import { previewAgreementReport } from "@/data/console-preview";

describe("agreement within ±0.5", () => {
  it("counts a half-band difference as a match and a full band as not", () => {
    expect(withinTolerance(6, 6.5)).toBe(true);
    expect(withinTolerance(6.5, 6)).toBe(true);
    expect(withinTolerance(6, 7)).toBe(false);
  });

  it("files Task 1's task_achievement under the shared TR/TA key", () => {
    expect(normalizeBands({ task_achievement: 6, overall: 6 })).toEqual({
      task_response: 6,
      overall: 6,
    });
  });

  it("computes per-criterion rates and leaves a criterion with no pair as null", () => {
    const rates = matchRates([
      {
        ai: { overall: 6, lexical_resource: 6 },
        teacher: { overall: 6.5, lexical_resource: 7 },
      },
      {
        ai: { overall: 7, lexical_resource: 6 },
        teacher: { overall: 5.5, lexical_resource: 6 },
      },
      { ai: { overall: 5 }, teacher: { overall: 5 } },
      {
        ai: { overall: 6, task_achievement: 6 },
        teacher: { overall: 6, task_response: 6.5 },
      },
    ]);
    expect(rates.overall).toBe(0.75);
    expect(rates.lexical_resource).toBe(0.5);
    expect(rates.task_response).toBe(1);
    expect(rates.coherence_cohesion).toBeNull();
  });
});

describe("gates", () => {
  it("passes a gate exactly at the threshold and never without a rate", () => {
    expect(passesGate(0.75, 0.75)).toBe(true);
    expect(passesGate(0.7499, 0.75)).toBe(false);
    expect(passesGate(null, 0)).toBe(false);
  });

  it("decides a sample's verdict from its overall rate against 75% and 85%", () => {
    const pairs = Array.from({ length: 10 }, (_, index) => ({
      ai: { overall: 6 },
      teacher: { overall: index < 8 ? 6 : 7 },
    }));
    const sample = agreementSample(pairs);
    expect(sample.n).toBe(10);
    expect(sample.match_rate.overall).toBe(0.8);
    expect(sample.passes_december_target).toBe(true);
    expect(sample.passes_release).toBe(false);
  });

  it("builds the preview report from the same calculation", () => {
    const report = previewAgreementReport();
    expect(report.gates).toEqual({ december_target: 0.75, release: 0.85 });
    expect(report.eval_set.n).toBe(100);
    expect(report.overrides.passes_december_target).toBe(
      passesGate(report.overrides.match_rate.overall, 0.75)
    );
  });
});

describe("low-confidence queue", () => {
  const job = (
    id: string,
    confidence: number | null,
    needs_review = true
  ): GradingJobSummary => ({
    job_id: id,
    status: "succeeded",
    task: "task2",
    created_at: `2026-12-08T00:00:0${id.length}Z`,
    completed_at: null,
    overall_band: 6,
    confidence,
    needs_review,
    review_reasons: [],
  });

  it("keeps only jobs needing review, least confident first, unknown last", () => {
    const queue = lowConfidenceQueue([
      job("a", 0.58),
      job("b", null),
      job("c", 0.9, false),
      job("d", 0.31),
    ]);
    expect(queue.map((item) => item.job_id)).toEqual(["d", "a", "b"]);
  });
});

describe("formatRate", () => {
  it("renders Vietnamese percentages and a dash for no rate", () => {
    expect(formatRate(0.8125)).toBe("81,3%");
    expect(formatRate(0.75)).toBe("75%");
    expect(formatRate(null)).toBe("—");
  });
});
