/**
 * What a developer does about each EduAI error code. Shared by the endpoint
 * pages (before a call) and the Logs page (after one), so both give the same
 * advice.
 */
export type ErrorGuide = {
  status: number;
  /** `caller`: the integration has to change. `eduai`: retry, then report. */
  side: "caller" | "eduai";
  summary: string;
  fix: string;
  retryable: boolean;
  /** The message in the sample response; the live text may differ. */
  message: string;
};

const RETRY_THEN_REPORT =
  "Thử lại sau ít phút. Nếu vẫn lỗi, gửi request_id cho EduAI.";

export const ERROR_GUIDE = {
  INVALID_REQUEST: {
    status: 400,
    side: "caller",
    summary: "Request thiếu tham số hoặc có tham số sai.",
    fix: "So lại body và tham số với tài liệu của endpoint, rồi gửi lại.",
    retryable: false,
    message: "Request is invalid.",
  },
  UNAUTHORIZED: {
    status: 401,
    side: "caller",
    summary: "Thiếu API key hoặc key không còn dùng được.",
    fix: "Kiểm tra header X-API-Key và trạng thái của key.",
    retryable: false,
    message: "API key is missing or invalid.",
  },
  FORBIDDEN: {
    status: 403,
    side: "caller",
    summary: "Key không có scope mà endpoint này cần.",
    fix: "Dùng key có đúng scope, hoặc tạo key mới ở trang API Keys.",
    retryable: false,
    message: "API key does not have a required scope.",
  },
  NOT_FOUND: {
    status: 404,
    side: "caller",
    summary: "Không có dữ liệu với id này.",
    fix: "Lấy id từ endpoint danh sách rồi gọi lại.",
    retryable: false,
    message: "Resource was not found.",
  },
  IDEMPOTENCY_CONFLICT: {
    status: 409,
    side: "caller",
    summary: "Idempotency-Key này đã dùng cho một nội dung khác.",
    fix: "Tạo UUID mới cho mỗi bài. Chỉ dùng lại key khi gửi lại đúng nội dung cũ.",
    retryable: false,
    message: "Idempotency-Key was used with a different request.",
  },
  PAYLOAD_TOO_LARGE: {
    status: 413,
    side: "caller",
    summary: "Body vượt quá dung lượng cho phép.",
    fix: "Giảm dung lượng nội dung hoặc file trước khi gửi.",
    retryable: false,
    message: "Request body is too large.",
  },
  AUDIO_UNREADABLE: {
    status: 422,
    side: "caller",
    summary: "Không đọc được file audio.",
    fix: "Kiểm tra file có phát được không và đúng định dạng trong tài liệu.",
    retryable: false,
    message: "Audio could not be read.",
  },
  RATE_LIMITED: {
    status: 429,
    side: "caller",
    summary: "Gọi quá nhanh so với giới hạn.",
    fix: "Đợi theo header Retry-After, rồi thử lại với khoảng chờ tăng dần.",
    retryable: true,
    message: "Too many requests.",
  },
  QUOTA_EXCEEDED: {
    status: 429,
    side: "caller",
    summary: "Organization đã dùng hết hạn mức của gói.",
    fix: "Nâng gói hoặc chờ kỳ sau. Gửi lại ngay sẽ vẫn bị từ chối.",
    retryable: false,
    message: "Quota is exhausted.",
  },
  INTERNAL_ERROR: {
    status: 500,
    side: "eduai",
    summary: "EduAI gặp lỗi khi xử lý request.",
    fix: RETRY_THEN_REPORT,
    retryable: true,
    message: "Internal error.",
  },
  AI_SERVICE_ERROR: {
    status: 502,
    side: "eduai",
    summary: "Dịch vụ chấm gặp lỗi khi xử lý.",
    fix: RETRY_THEN_REPORT,
    retryable: true,
    message: "AI service failed.",
  },
  AI_SERVICE_TIMEOUT: {
    status: 504,
    side: "eduai",
    summary: "Dịch vụ chấm không trả kết quả kịp.",
    fix: RETRY_THEN_REPORT,
    retryable: true,
    message: "AI service timed out.",
  },
} satisfies Record<string, ErrorGuide>;

export type GuidedErrorCode = keyof typeof ERROR_GUIDE;

/** The guide for a code EduAI returned, or null for one not described yet. */
export function errorGuide(code: string | null): ErrorGuide | null {
  return code !== null && Object.hasOwn(ERROR_GUIDE, code)
    ? ERROR_GUIDE[code as GuidedErrorCode]
    : null;
}
