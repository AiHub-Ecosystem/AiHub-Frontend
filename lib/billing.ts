import { BILLING_ITEMS } from "@/data/billing-plans";

/** Days before a plan renews when the Console starts reminding. */
export const RENEWAL_REMINDER_DAYS = 7;

const DAY_MS = 86_400_000;

/** Amounts a bank transfer may be requested for, in VND: one per paid item. */
export const TOP_UP_AMOUNTS_VND: readonly number[] = BILLING_ITEMS.filter(
  (item) => item.price_vnd > 0
).map((item) => item.price_vnd);

/**
 * Whole days the credits last at the average of the last 7 days, or null when
 * nothing was used, because then there is nothing to estimate from.
 */
export function creditDaysLeft(remaining: number, usedLast7Days: number) {
  if (usedLast7Days <= 0) return null;
  return Math.floor(Math.max(0, remaining) / (usedLast7Days / 7));
}

/**
 * `1990000` → `"1.990.000 ₫"`. Grouped by hand rather than with Intl so the
 * output does not depend on the runtime's ICU data.
 */
export function formatVnd(amount: number) {
  if (!Number.isSafeInteger(amount))
    throw new RangeError("VND amounts are whole numbers");
  const sign = amount < 0 ? "−" : "";
  const digits = String(Math.abs(amount)).replace(
    /\B(?=(\d{3})+(?!\d))/gu,
    "."
  );
  return `${sign}${digits} ₫`;
}

/**
 * Transfer memo for a VietQR bank transfer. Banks strip diacritics and many
 * punctuation marks, so the memo keeps only A–Z, 0–9 and single spaces. The
 * Organization ID is kept whole so a payment always matches one Organization.
 */
export function buildVietQrTransferMemo(
  organizationId: string,
  reference?: string
) {
  const clean = (value: string) =>
    value.toUpperCase().replace(/[^A-Z0-9]/gu, "");
  const organization = clean(organizationId);
  if (!organization)
    throw new RangeError("organizationId has no usable characters");
  const suffix = reference ? clean(reference) : "";
  return ["EduAI", organization, suffix].filter(Boolean).join(" ");
}

export type RenewalState = "active" | "due_soon" | "expired";

export type RenewalReminder = {
  state: RenewalState;
  /** Whole days until renewal, rounded up; 0 or less once it has passed. */
  daysLeft: number;
  /** Whether the Console shows the renewal banner. */
  showBanner: boolean;
};

/** Renewal reminder: shown from `windowDays` before renewal and after it lapses. */
export function renewalReminder(
  renewsAt: string | Date,
  now: Date,
  windowDays = RENEWAL_REMINDER_DAYS
): RenewalReminder {
  const renews = new Date(renewsAt).getTime();
  if (Number.isNaN(renews)) throw new RangeError("renewsAt is not a date");
  const remainingMs = renews - now.getTime();
  const daysLeft = Math.ceil(remainingMs / DAY_MS);
  const state: RenewalState =
    remainingMs <= 0
      ? "expired"
      : daysLeft <= windowDays
        ? "due_soon"
        : "active";
  return { state, daysLeft, showBanner: state !== "active" };
}
