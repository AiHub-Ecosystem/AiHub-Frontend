import {
  AGREEMENT_KEYS,
  type AgreementGates,
  type AgreementKey,
  type AgreementSample,
  type GradingJobSummary,
} from "@/lib/grader-contract";

/** AI and teacher bands agree when they differ by at most this much. */
export const AGREEMENT_TOLERANCE = 0.5;

/** Match-rate gates: the December target and the release gate. */
export const AGREEMENT_GATES: AgreementGates = {
  december_target: 0.75,
  release: 0.85,
};

/** Below this confidence the grader flags a result for human review. */
export const LOW_CONFIDENCE_THRESHOLD = 0.6;

/** Bands for one essay; Task 1 may name its first criterion task_achievement. */
export type BandSet = Partial<
  Record<AgreementKey | "task_achievement", number>
>;

/** One AI result next to the teacher's bands for the same essay. */
export type BandPair = { ai: BandSet; teacher: BandSet };

/**
 * Task 1 reports `task_achievement`; agreement shares the TR/TA slot, so a
 * band given under either name lands in `task_response`.
 */
export function normalizeBands(
  bands: BandSet
): Partial<Record<AgreementKey, number>> {
  const { task_achievement, ...rest } = bands;
  return rest.task_response === undefined && task_achievement !== undefined
    ? { ...rest, task_response: task_achievement }
    : rest;
}

export function withinTolerance(
  ai: number,
  teacher: number,
  tolerance = AGREEMENT_TOLERANCE
) {
  // Bands are multiples of 0.5; the epsilon absorbs float noise only.
  return Math.abs(ai - teacher) <= tolerance + 1e-9;
}

/**
 * Share of pairs whose AI band is within tolerance of the teacher's, per key.
 * A key with no pair carrying both bands has no rate (`null`), not 0%.
 */
export function matchRates(
  pairs: BandPair[],
  tolerance = AGREEMENT_TOLERANCE
): Record<AgreementKey, number | null> {
  const rates = {} as Record<AgreementKey, number | null>;
  for (const key of AGREEMENT_KEYS) {
    let compared = 0;
    let matched = 0;
    for (const pair of pairs) {
      const ai = normalizeBands(pair.ai)[key];
      const teacher = normalizeBands(pair.teacher)[key];
      if (ai === undefined || teacher === undefined) continue;
      compared += 1;
      if (withinTolerance(ai, teacher, tolerance)) matched += 1;
    }
    rates[key] = compared === 0 ? null : matched / compared;
  }
  return rates;
}

/** A rate passes a gate when it reaches it; no rate never passes. */
export function passesGate(rate: number | null, gate: number) {
  return rate !== null && rate + 1e-9 >= gate;
}

/**
 * A sample passes a gate on its overall match rate. Per-criterion verdicts
 * are shown alongside but do not decide the sample's verdict.
 */
export function agreementSample(
  pairs: BandPair[],
  gates: AgreementGates = AGREEMENT_GATES,
  tolerance = AGREEMENT_TOLERANCE
): AgreementSample {
  const match_rate = matchRates(pairs, tolerance);
  return {
    n: pairs.length,
    match_rate,
    passes_december_target: passesGate(
      match_rate.overall,
      gates.december_target
    ),
    passes_release: passesGate(match_rate.overall, gates.release),
  };
}

export function isLowConfidence(confidence: number | null) {
  return confidence !== null && confidence < LOW_CONFIDENCE_THRESHOLD;
}

/** Jobs waiting for a teacher, least confident first, unknown confidence last. */
export function lowConfidenceQueue(jobs: GradingJobSummary[]) {
  return jobs
    .filter((job) => job.needs_review)
    .sort(
      (a, b) =>
        (a.confidence ?? Number.POSITIVE_INFINITY) -
          (b.confidence ?? Number.POSITIVE_INFINITY) ||
        a.created_at.localeCompare(b.created_at)
    );
}

/** `0.8125` → `"81,3%"`; a missing rate reads as an em dash. */
export function formatRate(rate: number | null) {
  if (rate === null) return "—";
  return `${(Math.round(rate * 1000) / 10).toLocaleString("vi-VN", {
    maximumFractionDigits: 1,
  })}%`;
}
