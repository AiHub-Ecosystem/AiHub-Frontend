import {
  canRetryAutomatically,
  type PracticeError,
} from "@/lib/writing-practice-relay";

const BUSY = "Dịch vụ đang bận hoặc tạm gián đoạn.";
const TOO_MANY = "Đang có quá nhiều yêu cầu.";

const MESSAGES: Readonly<Record<string, string>> = {
  NETWORK_ERROR: "Không gửi được yêu cầu. Hãy kiểm tra kết nối mạng.",
  UNAUTHORIZED: "Mã API không đúng hoặc đã hết hiệu lực.",
  FORBIDDEN: "Mã API này không có quyền dùng phần luyện tập Writing.",
  ENVIRONMENT_NOT_ALLOWED: "Mã API này không dùng được ở môi trường này.",
  INVALID_USER_IDENTITY: "Mã người dùng không được chấp nhận.",
  USER_IDENTITY_REQUIRED: "Cần có mã người dùng.",
  INVALID_REQUEST: "Thông tin đã nhập không hợp lệ.",
  NOT_FOUND: "Không tìm thấy bài này với mã người dùng hiện tại.",
  QUOTA_EXCEEDED: "Tổ chức đã dùng hết hạn mức.",
  RATE_LIMITED: TOO_MANY,
  CONCURRENCY_LIMIT: TOO_MANY,
  WRITING_GENERATION_IN_PROGRESS: "Bài này đang được tạo.",
  AI_SERVICE_UNAVAILABLE: BUSY,
  AI_SERVICE_TIMEOUT: BUSY,
  AI_SERVICE_THROTTLED: BUSY,
  SERVICE_OVERLOADED: BUSY,
};

/** What went wrong, in words; the code stays for a support request. */
export function practiceErrorText(error: PracticeError): string {
  const message = MESSAGES[error.code];
  return [
    message ? `${message} (${error.code})` : error.code,
    ...(canRetryAutomatically(error) ? ["Bạn có thể thử lại."] : []),
  ].join(" ");
}
