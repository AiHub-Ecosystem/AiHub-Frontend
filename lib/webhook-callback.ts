export const CALLBACK_URL_MAX_LENGTH = 2_000;

export type CallbackUrlProblem =
  "empty" | "too_long" | "invalid" | "not_https" | "has_credentials";

export const CALLBACK_URL_MESSAGES: Record<CallbackUrlProblem, string> = {
  empty: "Nhập URL nhận webhook.",
  too_long: `URL tối đa ${CALLBACK_URL_MAX_LENGTH.toLocaleString("vi-VN")} ký tự.`,
  invalid: "URL không hợp lệ.",
  not_https: "URL phải dùng https://.",
  has_credentials: "Không đặt tên đăng nhập hay mật khẩu trong URL.",
};

/**
 * A callback URL the grader may deliver to: absolute https, no userinfo.
 * Whether the host resolves to a private address is the backend's check at
 * delivery time; a browser-side rule could not see the resolution.
 */
export function validateCallbackUrl(
  value: unknown
):
  | { url: string; problem?: never }
  | { problem: CallbackUrlProblem; url?: never } {
  if (typeof value !== "string" || !value.trim()) return { problem: "empty" };
  const trimmed = value.trim();
  if (trimmed.length > CALLBACK_URL_MAX_LENGTH) return { problem: "too_long" };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { problem: "invalid" };
  }
  if (url.protocol !== "https:") return { problem: "not_https" };
  if (url.username || url.password) return { problem: "has_credentials" };
  return { url: url.toString() };
}
