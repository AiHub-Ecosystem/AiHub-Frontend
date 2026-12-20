/** Usage at or above this share of the plan limit warns before it blocks. */
export const QUOTA_WARNING_RATIO = 0.8;

export type QuotaLevel = "ok" | "warning" | "exceeded";

export type QuotaStatus = {
  used: number;
  limit: number;
  /** Whole percent used, floored so 99.9% never reads as 100%. */
  percent: number;
  remaining: number;
  level: QuotaLevel;
};

/**
 * Where an Organization stands against its plan limit (PRD G-27). At the
 * limit EduAI answers 429 `QUOTA_EXCEEDED`; the Console warns before that.
 */
export function quotaStatus(used: number, limit: number): QuotaStatus {
  if (!Number.isFinite(used) || used < 0)
    throw new RangeError("used must be a non-negative number");
  if (!Number.isFinite(limit) || limit <= 0)
    throw new RangeError("limit must be a positive number");
  const ratio = used / limit;
  return {
    used,
    limit,
    percent: Math.floor(ratio * 100),
    remaining: Math.max(0, limit - used),
    level:
      ratio >= 1 ? "exceeded" : ratio >= QUOTA_WARNING_RATIO ? "warning" : "ok",
  };
}

/** Bar heights as a share of the busiest day, for a dependency-free chart. */
export function barHeights(values: number[]) {
  const max = Math.max(0, ...values);
  return values.map((value) => (max === 0 ? 0 : value / max));
}

/**
 * Calls the period is on track to use if the rest of it matches the daily
 * average so far. `elapsedDays` counts today as a whole day.
 */
export function projectedUsage(
  used: number,
  elapsedDays: number,
  periodDays: number
) {
  if (elapsedDays <= 0) return used;
  return Math.round((used / elapsedDays) * periodDays);
}
