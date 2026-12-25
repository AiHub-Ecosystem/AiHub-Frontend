/**
 * The reference shown beside each endpoint's form: what comes back, and what
 * can go wrong. The pinned contract is 1.2 MB, too large to send to the
 * browser, so the rows are written here and
 * tests/unit/endpoint-reference.test.ts checks each one against it.
 */
import type { CatalogEndpoint } from "@/data/console-catalog";
import { ERROR_GUIDE, type GuidedErrorCode } from "@/data/error-guide";
import { sandboxAnswer } from "@/data/sandbox-samples";

export type ResponseField = { path: string; type: string; meaning: string };

const field = (path: string, type: string, meaning: string): ResponseField => ({
  path,
  type,
  meaning,
});

const REQUEST_ID = field(
  "meta.request_id",
  "string",
  "Mã để tra log và báo hỗ trợ"
);
const NEXT_CURSOR = field(
  "data.next_cursor",
  "string | null",
  "Dùng để lấy trang tiếp; null là hết"
);

function templateFields(task: 1 | 2) {
  return [
    field("data.templates[]", "array", "Danh sách đề"),
    field("data.templates[].id", "integer", "Mã đề"),
    field("data.templates[].question", "string", "Nội dung đề"),
    field(
      "data.templates[].type_name",
      "string",
      task === 1 ? "Dạng biểu đồ" : "Dạng câu hỏi"
    ),
    ...(task === 1
      ? [field("data.templates[].image_url", "string", "Ảnh biểu đồ của đề")]
      : []),
    field("data.templates[].source_name", "string", "Nguồn của đề"),
    NEXT_CURSOR,
    REQUEST_ID,
  ];
}

const TEST_LIST = [
  field("data.tests[]", "array", "Danh sách đề"),
  field("data.tests[].id", "integer", "Mã đề, dùng để lấy chi tiết"),
  field("data.tests[].title", "string", "Tên đề"),
  field("data.tests[].total_questions", "integer", "Số câu hỏi"),
  field("data.tests[].estimated_minutes", "integer", "Thời gian làm dự kiến"),
  field("data.tests[].question_types", "array", "Các dạng câu hỏi trong đề"),
  NEXT_CURSOR,
  REQUEST_ID,
];

const WRITING_GRADE = [
  field("data.overall_band", "number", "Band tổng của bài"),
  field("data.criteria[]", "array", "Band, nhận xét và lỗi theo từng tiêu chí"),
  field("data.overall_assessment", "object", "Nhận xét chung và tiến bộ"),
  field("data.error_priority[]", "array", "Lỗi nên sửa trước"),
  REQUEST_ID,
];

const EXERCISE = [
  field("data.meta", "object", "Dạng bài, mã lỗi, độ khó và hướng dẫn"),
  field("data.exercise[]", "array", "Câu hỏi, gợi ý và đáp án mẫu"),
  REQUEST_ID,
];

const FIELDS: Record<string, ResponseField[]> = {
  "kho-de.writing.task1-templates": templateFields(1),
  "kho-de.writing.task2-templates": templateFields(2),
  "kho-de.speaking.questions": [
    field("data.questions[]", "array", "Danh sách câu hỏi"),
    field("data.questions[].question_id", "string", "Mã câu hỏi"),
    field("data.questions[].part", "integer", "Part 1, 2 hoặc 3"),
    field("data.questions[].prompt_text", "string", "Nội dung câu hỏi"),
    field(
      "data.questions[].audio_url",
      "string",
      "Bản ghi một câu trả lời mẫu; link dùng được 15 phút"
    ),
    REQUEST_ID,
  ],
  "kho-de.speaking.library": [
    field("data.topics[]", "array", "Danh sách chủ đề"),
    field("data.topics[].id", "integer", "Mã chủ đề"),
    field("data.topics[].topic", "string", "Tên chủ đề"),
    field("data.topics[].part", "integer", "Part 1, 2 hoặc 3"),
    field("data.topics[].questions", "array", "Các câu hỏi của chủ đề"),
    NEXT_CURSOR,
    REQUEST_ID,
  ],
  "kho-de.reading.tests": TEST_LIST,
  "kho-de.listening.tests": TEST_LIST,
  "kho-de.reading.test": [
    field("data.test", "object", "Đề đầy đủ: bài đọc và câu hỏi"),
    field("data.test.title", "string", "Tên đề"),
    field("data.test.parts[]", "array", "Từng phần kèm bài đọc và câu hỏi"),
    REQUEST_ID,
  ],
  "kho-de.listening.test": [
    field("data.test", "object", "Đề đầy đủ: audio và câu hỏi"),
    field("data.test.title", "string", "Tên đề"),
    field("data.test.audios[]", "array", "File audio của đề"),
    field("data.test.parts[]", "array", "Từng phần kèm câu hỏi"),
    REQUEST_ID,
  ],
  "cham-chua.writing.task2-grade": WRITING_GRADE,
  "cham-chua.writing.task1-grade": WRITING_GRADE,
  "cham-chua.speaking.question-grade": [
    field("data.scores", "object", "Band tổng và band từng tiêu chí"),
    field("data.transcript", "object", "Lời nói đã chuyển thành chữ"),
    field("data.overall_feedback", "object", "Nhận xét chung"),
    field("data.criteria", "object", "Nhận xét theo từng tiêu chí"),
    field("data.error_priority[]", "array", "Lỗi nên sửa trước"),
    REQUEST_ID,
  ],
  "bai-tap.writing.micro": EXERCISE,
  "bai-tap.writing.long": EXERCISE,
  "bai-tap.writing.grade": [
    field("data.score", "integer", "Điểm của câu trả lời"),
    field("data.comment", "string", "Nhận xét cho học viên"),
    REQUEST_ID,
  ],
};

export function responseFields(endpoint: CatalogEndpoint): ResponseField[] {
  return FIELDS[endpoint.id] ?? [];
}

/** The errors worth handling for one endpoint, from what it accepts. */
export function endpointErrors(endpoint: CatalogEndpoint): GuidedErrorCode[] {
  const key = endpoint.auth === "key";
  const has = (name: string) =>
    endpoint.params.some((param) => param.name === name);
  const when = (on: boolean, code: GuidedErrorCode) => (on ? [code] : []);
  const grades = endpoint.method === "POST";
  return [
    "INVALID_REQUEST",
    ...when(key, "UNAUTHORIZED"),
    ...when(key, "FORBIDDEN"),
    ...when(has("id"), "NOT_FOUND"),
    ...when(has("Idempotency-Key"), "IDEMPOTENCY_CONFLICT"),
    ...when(endpoint.body !== null, "PAYLOAD_TOO_LARGE"),
    ...when(endpoint.body?.kind === "multipart", "AUDIO_UNREADABLE"),
    ...when(key, "RATE_LIMITED"),
    ...when(grades, "QUOTA_EXCEEDED"),
    "INTERNAL_ERROR",
    ...when(grades, "AI_SERVICE_TIMEOUT"),
  ];
}

const SAMPLE_REQUEST_ID = "req_01JG0000000000000000000000";
const SAMPLE_DATE = new Date("2026-12-26T00:00:00.000Z");

export type SampleResponse = { status: number; body: unknown };

/** One sample per status: the success first, then each error's shape. */
export function sampleResponses(endpoint: CatalogEndpoint): SampleResponse[] {
  const success = sandboxAnswer(
    endpoint,
    { id: "1" },
    SAMPLE_REQUEST_ID,
    SAMPLE_DATE
  );
  const samples: SampleResponse[] = success
    ? [{ status: success.status, body: JSON.parse(success.body) }]
    : [];
  for (const code of endpointErrors(endpoint)) {
    const { status, message, retryable } = ERROR_GUIDE[code];
    if (samples.some((sample) => sample.status === status)) continue;
    samples.push({
      status,
      body: {
        error: {
          code,
          message,
          request_id: SAMPLE_REQUEST_ID,
          retryable,
          ...(status === 429 ? { retry_after_ms: 12_000 } : {}),
        },
      },
    });
  }
  return samples;
}
