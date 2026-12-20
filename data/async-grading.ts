/**
 * Tài liệu cho API chấm Writing bất đồng bộ (`/v2/jobs`) và webhook. Hợp đồng
 * lấy từ grader backend đang được xây song song; các endpoint này CHƯA có
 * trong EduAI OpenAPI đã ghim (data/aihub-contract/openapi.json), nên trang
 * tài liệu gắn nhãn Beta/Preview. Xem docs/adr/0027.
 */
import type {
  EndpointReference,
  ErrorResponse,
  IntegrationStep,
  ProductOverview,
  RequestHeader,
} from "@/data/api-reference";
import { PRODUCTION_HOST } from "@/data/docs-guide";

export const ASYNC_PREVIEW_NOTE =
  "Beta — các endpoint /v2 chưa có trong EduAI API contract đã ghim; tên trường và host có thể còn thay đổi trước khi phát hành.";

export const ASYNC_GRADING_OVERVIEW: ProductOverview = {
  summary:
    "Gửi bài Writing để chấm bất đồng bộ: nhận job_id ngay (202), rồi đọc kết quả qua GET /v2/jobs/{job_id} hoặc nhận webhook có chữ ký khi job xong. Kết quả có band 4 tiêu chí, nhận xét theo đoạn, điểm yếu theo taxonomy, độ tin cậy và cờ needs_review.",
  baseUrl: "api.aihubproduction.com",
  facts: [
    { label: "Định dạng", value: "application/json" },
    { label: "Xác thực", value: "API key (scope writing.grade)" },
    { label: "Mục tiêu latency", value: "≤ 60 giây cho 90% job Writing" },
    { label: "Trạng thái", value: "Beta (preview)" },
  ],
};

export const ASYNC_GRADING_STEPS: IntegrationStep[] = [
  {
    title: "Tạo job",
    description:
      "POST /v2/jobs/writing với task, question và essay (bắt buộc, không rỗng). Task 1 gửi thêm image_url của biểu đồ. Có thể gửi callback_url để nhận webhook và metadata.external_id để đối chiếu với hệ thống của bạn. Thiếu question hoặc essay rỗng trả 422 kèm lý do.",
  },
  {
    title: "Nhận kết quả",
    description:
      "Cách khuyến nghị: webhook tới callback_url, xác minh X-EduAI-Signature trước khi tin nội dung. Cách dự phòng: poll GET /v2/jobs/{job_id} với backoff (ví dụ 2s, 4s, 8s… tối đa 15s) tới khi status là succeeded hoặc failed.",
  },
  {
    title: "Hiển thị và đưa vào hàng chờ xem lại",
    description:
      "Job có needs_review = true (độ tin cậy dưới 0,6, bài quá ngắn, có thể lạc đề…) nên được giáo viên xem trước khi trả cho học viên. Lấy danh sách qua GET /v2/jobs?needs_review=true.",
  },
  {
    title: "Ghi lại điểm giáo viên sửa",
    description:
      "Khi giáo viên chấm lại, gửi POST /v2/overrides. EduAI dùng override để đo tỷ lệ khớp AI–giáo viên trong ±0,5 band (GET /v2/quality/agreement), so với mốc 75% (tháng 12) và 85% (release).",
  },
];

export const ASYNC_GRADING_HEADERS: RequestHeader[] = [
  { name: "X-API-Key", value: "$AIHUB_API_KEY" },
  { name: "Content-Type", value: "application/json" },
];

export const WRITING_JOB_RESULT_EXAMPLE = {
  overall_band: 6.5,
  criteria: {
    task_response: {
      band: 6,
      strengths: ["Nêu rõ quan điểm ở mở bài"],
      band_reason: "Ý chính có phát triển nhưng ví dụ còn chung chung.",
    },
    coherence_cohesion: {
      band: 7,
      strengths: ["Chia đoạn hợp lý"],
      band_reason: "Liên kết rõ, đôi chỗ lạm dụng từ nối.",
    },
    lexical_resource: {
      band: 6,
      strengths: ["Dùng được một số từ học thuật"],
      band_reason: "Có lỗi collocation lặp lại.",
    },
    grammatical_range_accuracy: {
      band: 6.5,
      strengths: ["Có câu phức"],
      band_reason: "Lỗi mạo từ không gây khó hiểu.",
    },
  },
  paragraph_comments: [
    {
      paragraph_index: 1,
      criterion: "lexical_resource",
      quote: "make a research",
      comment: "Collocation chưa đúng.",
      suggestion: "do research",
      error_code: "collocation_error",
    },
  ],
  weaknesses: [
    {
      skill: "writing",
      criterion: "lexical_resource",
      sub_skill: "collocation",
      code: "collocation_error",
      label_vi: "Kết hợp từ chưa tự nhiên",
      count: 2,
    },
  ],
  confidence: 0.82,
  needs_review: false,
  review_reasons: [],
  pii_redacted: true,
};

const JOB_ID = "job_01JF3Q8Y4R2N6M5K7H9G1D0C2B";

export const ASYNC_GRADING_REFERENCE: Record<string, EndpointReference> = {
  "create-writing-job": {
    slug: "create-writing-job",
    requestFields: [
      {
        name: "task",
        type: '"task1" | "task2"',
        required: true,
        description:
          "Loại bài. task1 chấm Task Achievement, task2 chấm Task Response.",
      },
      {
        name: "question",
        type: "string",
        required: true,
        description: "Đề bài. Thiếu trường này trả 422.",
      },
      {
        name: "essay",
        type: "string",
        required: true,
        description:
          "Bài làm, không được rỗng. Tên, email, số điện thoại của học viên bị lược bỏ trước khi gửi cho mô hình.",
      },
      {
        name: "topic",
        type: "string",
        required: false,
        description: "Chủ đề, văn bản tự do.",
      },
      {
        name: "image_url",
        type: "string (uri)",
        required: false,
        description: "Ảnh biểu đồ cho Task 1.",
      },
      {
        name: "callback_url",
        type: "string (https uri)",
        required: false,
        description: "URL nhận webhook job.succeeded / job.failed.",
      },
      {
        name: "metadata",
        type: "object",
        required: false,
        description:
          "student_name, student_names[] (để lược bỏ khỏi bài trước khi chấm) và external_id (mã đối chiếu của bạn).",
      },
    ],
    requestExample: {
      task: "task2",
      question:
        "Some people think universities should focus on academic subjects. Discuss both views and give your opinion.",
      essay: "Universities have traditionally focused on academic subjects…",
      topic: "education",
      callback_url: "https://your-backend.example/hooks/aihub",
      metadata: {
        student_name: "Nguyen Van A",
        external_id: "submission-8812",
      },
    },
    responseDescription:
      "202 Accepted: job đã vào hàng đợi. Lưu job_id để đối chiếu với webhook hoặc để poll.",
    responseExample: {
      job_id: JOB_ID,
      status: "queued",
      created_at: "2026-12-08T09:30:00Z",
    },
    notes: [
      ASYNC_PREVIEW_NOTE,
      "422 khi thiếu question hoặc essay rỗng; body lỗi nêu rõ trường nào.",
      "Không cần giữ kết nối 60–90 giây như endpoint chấm đồng bộ /v1: request trả về ngay.",
    ],
    errors: {
      items: [
        {
          status: "422",
          tone: "warn",
          title: "Thiếu đề bài hoặc bài làm rỗng",
          description: "question là bắt buộc; essay phải có nội dung.",
          example: {
            detail: [
              { loc: ["body", "essay"], msg: "essay must not be empty" },
            ],
          },
        },
      ],
    },
  },
  "get-job": {
    slug: "get-job",
    requestFields: [
      {
        name: "job_id",
        type: "string (path)",
        required: true,
        description: "job_id nhận được khi tạo job.",
        sampleValue: JOB_ID,
      },
    ],
    requestExample: null,
    responseDescription:
      "status là queued, processing, succeeded hoặc failed. Khi succeeded có result; khi failed có error. Mỗi job ghi model_version, latency_ms và cost_usd.",
    responseExample: {
      job_id: JOB_ID,
      status: "succeeded",
      task: "task2",
      created_at: "2026-12-08T09:30:00Z",
      started_at: "2026-12-08T09:30:01Z",
      completed_at: "2026-12-08T09:30:39Z",
      latency_ms: 38_412,
      model_version: "writing-grader-2026-12",
      cost_usd: 0.0123,
      result: WRITING_JOB_RESULT_EXAMPLE,
    },
    notes: [
      ASYNC_PREVIEW_NOTE,
      "Criteria của Task 1 dùng task_achievement thay cho task_response.",
      "review_reasons gồm: essay_too_short, criteria_spread_high, possible_off_topic, parsing_error, low_confidence.",
    ],
  },
  "list-jobs": {
    slug: "list-jobs",
    requestFields: [
      {
        name: "needs_review",
        type: "boolean (query)",
        required: false,
        description: "true để chỉ lấy job cần giáo viên xem lại.",
        sampleValue: "true",
      },
      {
        name: "limit",
        type: "int (query)",
        required: false,
        description: "Số job tối đa trả về.",
        sampleValue: "50",
      },
    ],
    requestExample: null,
    responseDescription:
      "items là bản tóm tắt job kèm confidence, needs_review và review_reasons.",
    responseExample: {
      items: [
        {
          job_id: JOB_ID,
          status: "succeeded",
          task: "task2",
          created_at: "2026-12-08T09:30:00Z",
          confidence: 0.41,
          needs_review: true,
          review_reasons: ["essay_too_short", "low_confidence"],
        },
      ],
    },
    notes: [ASYNC_PREVIEW_NOTE],
  },
  "create-override": {
    slug: "create-override",
    requestFields: [
      {
        name: "job_id",
        type: "string",
        required: true,
        description: "Job được chấm lại.",
      },
      {
        name: "teacher_bands",
        type: "object",
        required: true,
        description:
          "overall (tuỳ chọn), task_response hoặc task_achievement, coherence_cohesion, lexical_resource, grammatical_range_accuracy.",
      },
      {
        name: "note",
        type: "string",
        required: false,
        description: "Ghi chú của giáo viên.",
      },
      {
        name: "teacher_id",
        type: "string",
        required: false,
        description: "Mã giáo viên của bạn.",
      },
    ],
    requestExample: {
      job_id: JOB_ID,
      teacher_bands: {
        overall: 6,
        task_response: 6,
        coherence_cohesion: 6.5,
        lexical_resource: 5.5,
        grammatical_range_accuracy: 6,
      },
      note: "LR thấp hơn do lặp từ.",
      teacher_id: "teacher_17",
    },
    responseDescription:
      "201 Created, kèm band AI và band giáo viên để so sánh.",
    responseExample: {
      override_id: "ovr_01JF3QB2",
      job_id: JOB_ID,
      ai_bands: {
        overall: 6.5,
        task_response: 6,
        coherence_cohesion: 7,
        lexical_resource: 6,
        grammatical_range_accuracy: 6.5,
      },
      teacher_bands: {
        overall: 6,
        task_response: 6,
        coherence_cohesion: 6.5,
        lexical_resource: 5.5,
        grammatical_range_accuracy: 6,
      },
      note: "LR thấp hơn do lặp từ.",
      created_at: "2026-12-08T10:02:00Z",
    },
    notes: [ASYNC_PREVIEW_NOTE],
  },
  "quality-agreement": {
    slug: "quality-agreement",
    requestFields: [],
    requestExample: null,
    responseDescription:
      "Tỷ lệ AI khớp giáo viên trong ±tolerance band, tổng và theo từng tiêu chí, tính trên override và trên bộ eval 100 bài; so với mốc december_target (75%) và release (85%).",
    responseExample: {
      tolerance: 0.5,
      gates: { december_target: 0.75, release: 0.85 },
      overrides: {
        n: 48,
        match_rate: {
          overall: 0.8,
          task_response: 0.75,
          coherence_cohesion: 0.8,
          lexical_resource: 0.71,
          grammatical_range_accuracy: 0.83,
        },
        passes_december_target: true,
        passes_release: false,
      },
      eval_set: {
        n: 100,
        match_rate: {
          overall: 0.86,
          task_response: 0.82,
          coherence_cohesion: 0.9,
          lexical_resource: 0.78,
          grammatical_range_accuracy: 0.86,
        },
        passes_december_target: true,
        passes_release: true,
      },
    },
    notes: [
      ASYNC_PREVIEW_NOTE,
      "Console hiển thị báo cáo này ở mục Chất lượng chấm.",
    ],
  },
};

const ASYNC_ERRORS: ErrorResponse[] = [
  {
    status: "202",
    tone: "ok",
    title: "Đã nhận job",
    description:
      "Job vào hàng đợi; kết quả đến qua webhook hoặc GET /v2/jobs/{job_id}.",
    example: {
      job_id: JOB_ID,
      status: "queued",
      created_at: "2026-12-08T09:30:00Z",
    },
  },
  {
    status: "422",
    tone: "warn",
    title: "Request không hợp lệ",
    description: "Thiếu question, essay rỗng hoặc sai kiểu dữ liệu.",
    example: { detail: [{ loc: ["body", "question"], msg: "Field required" }] },
  },
  {
    status: "404",
    tone: "warn",
    title: "Không có job",
    description:
      "job_id không tồn tại hoặc không thuộc Organization của API key.",
    example: { detail: "Job not found" },
  },
];

export const ASYNC_GRADING_ERRORS = {
  intro: `${ASYNC_PREVIEW_NOTE} Job thất bại vẫn trả 200 ở GET /v2/jobs/{job_id} với status failed và error.`,
  items: ASYNC_ERRORS,
};

/* ---------------------------------------------------------- guide snippets */

export const CREATE_JOB_CURL = `curl -X POST '${PRODUCTION_HOST}/v2/jobs/writing' \\
  -H "X-API-Key: $AIHUB_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "task": "task2",
    "question": "Some people think universities should focus on academic subjects. Discuss both views and give your opinion.",
    "essay": "Universities have traditionally focused on academic subjects...",
    "callback_url": "https://your-backend.example/hooks/aihub",
    "metadata": { "external_id": "submission-8812" }
  }'

# 202 Accepted
# { "job_id": "${JOB_ID}", "status": "queued", "created_at": "2026-12-08T09:30:00Z" }`;

export const WEBHOOK_DELIVERY_EXAMPLE = `POST /hooks/aihub HTTP/1.1
Content-Type: application/json
X-EduAI-Event: job.succeeded
X-EduAI-Delivery: 7c0e3a52-5d4b-4f3e-9b9e-2d1f0a6c8e11
X-EduAI-Signature: t=1765186239,v1=5f2b…(64 ký tự hex)

{"event":"job.succeeded","job_id":"${JOB_ID}","status":"succeeded","result":{"overall_band":6.5,…}}`;

export const VERIFY_NODE = `// Express: cần raw body để tính chữ ký — đừng JSON.parse trước khi xác minh.
import { createHmac, timingSafeEqual } from "node:crypto";
import express from "express";

const TOLERANCE_SECONDS = 300;
const app = express();

app.post("/hooks/aihub", express.raw({ type: "application/json" }), (req, res) => {
  const header = req.get("X-EduAI-Signature") ?? "";
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2)));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1) return res.sendStatus(400);
  if (Math.abs(Math.floor(Date.now() / 1000) - t) > TOLERANCE_SECONDS)
    return res.sendStatus(400); // quá cũ hoặc ở tương lai: có thể là replay

  const expected = createHmac("sha256", process.env.AIHUB_WEBHOOK_SECRET)
    .update(\`\${t}.\${req.body.toString("utf8")}\`)
    .digest();
  const received = Buffer.from(parts.v1, "hex");
  if (received.length !== expected.length || !timingSafeEqual(received, expected))
    return res.sendStatus(400);

  const event = JSON.parse(req.body.toString("utf8"));
  // Idempotent: cùng X-EduAI-Delivery có thể đến nhiều lần khi retry.
  enqueue(req.get("X-EduAI-Delivery"), event);
  res.sendStatus(200); // trả 2xx nhanh, xử lý nặng ở hàng đợi
});`;

export const VERIFY_PYTHON = `# Flask: dùng request.get_data() — raw body đúng như EduAI đã ký.
import hashlib, hmac, os, time
from flask import Flask, abort, request

TOLERANCE_SECONDS = 300
app = Flask(__name__)

@app.post("/hooks/aihub")
def aihub_webhook():
    header = request.headers.get("X-EduAI-Signature", "")
    parts = dict(p.strip().split("=", 1) for p in header.split(",") if "=" in p)
    try:
        t = int(parts["t"])
        received = parts["v1"]
    except (KeyError, ValueError):
        abort(400)
    if abs(int(time.time()) - t) > TOLERANCE_SECONDS:
        abort(400)  # quá cũ hoặc ở tương lai: có thể là replay

    raw_body = request.get_data()
    expected = hmac.new(
        os.environ["AIHUB_WEBHOOK_SECRET"].encode(),
        f"{t}.".encode() + raw_body,
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, received):
        abort(400)

    enqueue(request.headers.get("X-EduAI-Delivery"), request.get_json())
    return "", 200`;

export const POLL_NODE = `// Dự phòng khi không nhận được webhook: poll có backoff, dừng ở trạng thái cuối.
export async function waitForJob(jobId, { maxWaitMs = 120_000 } = {}) {
  const deadline = Date.now() + maxWaitMs;
  for (let delay = 2_000; Date.now() < deadline; delay = Math.min(delay * 2, 15_000)) {
    const response = await fetch(\`${PRODUCTION_HOST}/v2/jobs/\${jobId}\`, {
      headers: { "X-API-Key": process.env.AIHUB_API_KEY },
    });
    const job = await response.json();
    if (job.status === "succeeded" || job.status === "failed") return job;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(\`Job \${jobId} chưa xong sau \${maxWaitMs} ms\`);
}`;

export const WEAKNESS_TAXONOMY = [
  {
    criterion: "task_response / task_achievement",
    subSkills: "position_clarity, idea_development, data_selection, comparison",
  },
  {
    criterion: "coherence_cohesion",
    subSkills: "linking_devices, paragraphing",
  },
  {
    criterion: "lexical_resource",
    subSkills: "collocation, spelling, word_choice",
  },
  {
    criterion: "grammatical_range_accuracy",
    subSkills: "tense, articles, sentence_variety",
  },
];
