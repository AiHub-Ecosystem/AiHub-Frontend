import { describe, expect, it } from "vitest";
import { barHeights, projectedUsage, quotaStatus } from "@/lib/usage-quota";

describe("quotaStatus", () => {
  it("is ok below 80%", () => {
    expect(quotaStatus(799, 1000)).toMatchObject({
      level: "ok",
      percent: 79,
      remaining: 201,
    });
  });

  it("warns from 80% up to the limit", () => {
    expect(quotaStatus(800, 1000).level).toBe("warning");
    expect(quotaStatus(999, 1000)).toMatchObject({
      level: "warning",
      percent: 99,
    });
  });

  it("is exceeded at and over the limit, with nothing remaining", () => {
    expect(quotaStatus(1000, 1000).level).toBe("exceeded");
    expect(quotaStatus(1200, 1000)).toMatchObject({
      level: "exceeded",
      percent: 120,
      remaining: 0,
    });
  });

  it("refuses a non-positive limit or negative usage", () => {
    expect(() => quotaStatus(1, 0)).toThrow(RangeError);
    expect(() => quotaStatus(-1, 10)).toThrow(RangeError);
  });
});

describe("chart helpers", () => {
  it("scales bars to the busiest day and handles an empty period", () => {
    expect(barHeights([5, 10, 0])).toEqual([0.5, 1, 0]);
    expect(barHeights([0, 0])).toEqual([0, 0]);
  });

  it("projects period usage from the daily average so far", () => {
    expect(projectedUsage(1000, 10, 30)).toBe(3000);
    expect(projectedUsage(50, 0, 30)).toBe(50);
  });
});
