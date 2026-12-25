import { describe, expect, it } from "vitest";
import {
  BILLING_ITEMS,
  CREDITS_PER_SPEAKING_TEST,
  writingTask2Equivalent,
} from "@/data/billing-plans";
import {
  buildVietQrTransferMemo,
  creditDaysLeft,
  formatVnd,
  renewalReminder,
  TOP_UP_AMOUNTS_VND,
} from "@/lib/billing";

describe("formatVnd", () => {
  it("groups thousands with dots and appends the đồng sign", () => {
    expect(formatVnd(1_990_000)).toBe("1.990.000 ₫");
    expect(formatVnd(0)).toBe("0 ₫");
    expect(formatVnd(999)).toBe("999 ₫");
    expect(formatVnd(-5_000)).toBe("−5.000 ₫");
  });

  it("refuses fractional amounts", () => {
    expect(() => formatVnd(10.5)).toThrow(RangeError);
  });
});

describe("buildVietQrTransferMemo", () => {
  it("keeps the whole Organization ID with only bank-safe characters", () => {
    expect(
      buildVietQrTransferMemo("3f2a9c1e-7b4d-4e8a-9f10-2c3d4e5f6a7b", "a1b2c3")
    ).toBe("EduAI 3F2A9C1E7B4D4E8A9F102C3D4E5F6A7B A1B2C3");
  });

  it("omits an empty reference and rejects an unusable ID", () => {
    expect(buildVietQrTransferMemo("org_demo_wispace")).toBe(
      "EduAI ORGDEMOWISPACE"
    );
    expect(() => buildVietQrTransferMemo("---")).toThrow(RangeError);
  });
});

describe("renewalReminder", () => {
  const now = new Date("2026-12-08T10:00:00Z");

  it("stays quiet more than seven days out", () => {
    expect(renewalReminder("2026-12-16T10:00:01Z", now)).toEqual({
      state: "active",
      daysLeft: 9,
      showBanner: false,
    });
  });

  it("reminds from seven days before renewal", () => {
    expect(renewalReminder("2026-12-15T10:00:00Z", now)).toEqual({
      state: "due_soon",
      daysLeft: 7,
      showBanner: true,
    });
    expect(renewalReminder("2026-12-08T10:00:01Z", now).daysLeft).toBe(1);
  });

  it("reports a lapsed plan as expired", () => {
    expect(renewalReminder("2026-12-08T10:00:00Z", now).state).toBe("expired");
    expect(renewalReminder("2026-12-01T10:00:00Z", now)).toMatchObject({
      state: "expired",
      showBanner: true,
    });
  });

  it("rejects a date it cannot read", () => {
    expect(() => renewalReminder("not a date", now)).toThrow(RangeError);
  });
});

describe("price table", () => {
  it("matches the Task 2 equivalents in the BRD", () => {
    expect(
      BILLING_ITEMS.map((item) => writingTask2Equivalent(item.credits))
    ).toEqual([43, 1_086, 4_347, 14_347, 434]);
  });

  it("adds up to the 410 credits the BRD gives a 12-question Speaking test", () => {
    expect(CREDITS_PER_SPEAKING_TEST).toBe(410);
  });

  it("only takes transfers for paid items, each with its own amount", () => {
    expect(TOP_UP_AMOUNTS_VND).toEqual([
      1_990_000, 6_990_000, 19_900_000, 900_000,
    ]);
    expect(new Set(TOP_UP_AMOUNTS_VND).size).toBe(TOP_UP_AMOUNTS_VND.length);
  });
});

describe("creditDaysLeft", () => {
  it("estimates from the last 7 days and hides the guess without usage", () => {
    expect(creditDaysLeft(17_660, 26_950)).toBe(4);
    expect(creditDaysLeft(0, 700)).toBe(0);
    expect(creditDaysLeft(1_000, 0)).toBeNull();
  });
});
