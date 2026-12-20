import type { Metadata } from "next";
import Link from "next/link";
import { CodeBlock } from "@/components/docs/code-block";
import { DocsToc } from "../docs-toc";
import {
  ASYNC_PREVIEW_NOTE,
  CREATE_JOB_CURL,
  POLL_NODE,
  VERIFY_NODE,
  VERIFY_PYTHON,
  WEAKNESS_TAXONOMY,
  WEBHOOK_DELIVERY_EXAMPLE,
} from "@/data/async-grading";
import {
  REVIEW_REASON_LABELS,
  REVIEW_REASONS,
  WEBHOOK_RETRY_BACKOFF_SECONDS,
} from "@/lib/grader-contract";
import "../../aihub.css";
import "../docs.css";

export const metadata: Metadata = {
  title: "Chấm bất đồng bộ & webhook — EduAI",
  description:
    "Tạo job chấm IELTS Writing, nhận kết quả qua webhook có chữ ký HMAC, xác minh chữ ký bằng Node.js hoặc Python.",
};

const SECTIONS = [
  { id: "tao-job", label: "Tạo job" },
  { id: "nhan-ket-qua", label: "Nhận kết quả" },
  { id: "xac-minh", label: "Xác minh chữ ký" },
  { id: "retry", label: "Retry và idempotency" },
  { id: "ket-qua", label: "Đọc kết quả" },
  { id: "chat-luong", label: "Xem lại và độ khớp" },
];

const JOB_STATES = [
  ["queued", "Đã nhận, đang chờ chấm."],
  ["processing", "Đang chấm."],
  ["succeeded", "Có result. Webhook job.succeeded được gửi."],
  ["failed", "Có error. Webhook job.failed được gửi."],
];

export default function AsyncGradingGuidePage() {
  return (
    <div className="aihub aihub-docs">
      <div className="aihub-shell">
        <div className="docs-hero">
          <div className="docs-hero-copy">
            <p className="aihub-eyebrow">Hướng dẫn · Beta</p>
            <h1 className="aihub-title">Chấm bất đồng bộ &amp; webhook</h1>
            <p className="aihub-lede">
              Gửi bài Writing, nhận <code>job_id</code> ngay, và để EduAI gọi về
              backend của bạn khi chấm xong — không giữ kết nối 60–90 giây. Mục
              tiêu: 90% job Writing có kết quả trong 60 giây.
            </p>
            <aside className="docs-notice docs-notice--billing">
              <strong>Bản xem trước</strong>
              <p>{ASYNC_PREVIEW_NOTE}</p>
            </aside>
          </div>
        </div>

        <div className="docs-layout">
          <DocsToc sections={SECTIONS} />
          <main className="docs-content">
            <section className="aihub-category" id="tao-job">
              <div className="aihub-category-head">
                <h2 className="aihub-category-name">1. Tạo job chấm</h2>
              </div>
              <p className="aihub-prose">
                <code>POST /v2/jobs/writing</code> nhận <code>task</code>,{" "}
                <code>question</code> và <code>essay</code> (bắt buộc), cùng{" "}
                <code>image_url</code> cho biểu đồ Task 1. Gửi{" "}
                <code>callback_url</code> để nhận webhook. Tên, email và số điện
                thoại của học viên (kể cả tên bạn khai trong{" "}
                <code>metadata.student_name</code>) bị lược bỏ khỏi bài trước
                khi gửi cho mô hình.
              </p>
              <CodeBlock
                code={CREATE_JOB_CURL}
                label="Tạo job chấm Writing Task 2"
              />
              <p className="aihub-prose">
                Tham số đầy đủ:{" "}
                <Link href="/product/async-grading/api/create-writing-job">
                  API reference của POST /v2/jobs/writing
                </Link>
                .
              </p>
            </section>

            <section className="aihub-category" id="nhan-ket-qua">
              <div className="aihub-category-head">
                <h2 className="aihub-category-name">2. Nhận kết quả</h2>
              </div>
              <ul className="aihub-list">
                {JOB_STATES.map(([state, meaning]) => (
                  <li key={state}>
                    <code>{state}</code> — {meaning}
                  </li>
                ))}
              </ul>
              <p className="aihub-prose">
                Khi job xong, EduAI gửi <code>POST</code> tới{" "}
                <code>callback_url</code> với header <code>X-EduAI-Event</code>,{" "}
                <code>X-EduAI-Delivery</code> (UUID của lần giao) và{" "}
                <code>X-EduAI-Signature</code>:
              </p>
              <CodeBlock
                code={WEBHOOK_DELIVERY_EXAMPLE}
                label="Một webhook delivery"
              />
              <p className="aihub-prose">
                Không dùng được webhook (môi trường nội bộ, chưa có URL công
                khai)? Poll <code>GET /v2/jobs/{"{job_id}"}</code> có backoff:
              </p>
              <CodeBlock code={POLL_NODE} label="Poll job bằng Node.js" />
            </section>

            <section className="aihub-category" id="xac-minh">
              <div className="aihub-category-head">
                <h2 className="aihub-category-name">3. Xác minh chữ ký</h2>
              </div>
              <p className="aihub-callout">
                <code>
                  X-EduAI-Signature: t=&lt;unix giây&gt;,v1=&lt;hex&gt;
                </code>{" "}
                với{" "}
                <code>
                  v1 = HMAC-SHA256(signing_secret, `${"{t}"}.${"{raw_body}"}`)
                </code>
                . Tính trên raw body đúng từng byte — đừng parse rồi serialize
                lại.
              </p>
              <ul className="aihub-list">
                <li>Từ chối khi |now − t| &gt; 300 giây để chặn replay.</li>
                <li>
                  So sánh bằng hàm hằng thời gian (
                  <code>crypto.timingSafeEqual</code>,{" "}
                  <code>hmac.compare_digest</code>), không dùng <code>==</code>.
                </li>
                <li>
                  Signing secret chỉ hiện một lần khi tạo hoặc xoay trong
                  Console (mục Webhooks). Lưu vào secret manager.
                </li>
              </ul>
              <CodeBlock
                code={VERIFY_NODE}
                label="Xác minh webhook bằng Node.js (Express)"
              />
              <CodeBlock
                code={VERIFY_PYTHON}
                label="Xác minh webhook bằng Python (Flask)"
              />
              <p className="aihub-prose">
                Nút “Gửi thử một delivery” trong Console tạo một request mẫu ký
                bằng secret công khai <code>whsec_preview_test_only</code>, để
                bạn chạy thử code xác minh ở trên.
              </p>
            </section>

            <section className="aihub-category" id="retry">
              <div className="aihub-category-head">
                <h2 className="aihub-category-name">4. Retry và idempotency</h2>
              </div>
              <ul className="aihub-list">
                <li>
                  EduAI thử tối đa {WEBHOOK_RETRY_BACKOFF_SECONDS.length} lần,
                  chờ {WEBHOOK_RETRY_BACKOFF_SECONDS.join(" giây, ")} giây giữa
                  các lần (exponential backoff) khi bạn không trả 2xx kịp.
                </li>
                <li>
                  Cùng một <code>X-EduAI-Delivery</code> có thể tới nhiều lần —
                  lưu ID đã xử lý và bỏ qua bản lặp.
                </li>
                <li>
                  Trả 2xx ngay sau khi xác minh và đưa vào hàng đợi; xử lý nặng
                  làm sau.
                </li>
                <li>
                  Hết lượt retry mà vẫn lỗi? Kết quả vẫn đọc được qua{" "}
                  <code>GET /v2/jobs/{"{job_id}"}</code>.
                </li>
              </ul>
            </section>

            <section className="aihub-category" id="ket-qua">
              <div className="aihub-category-head">
                <h2 className="aihub-category-name">5. Đọc kết quả</h2>
              </div>
              <p className="aihub-prose">
                <code>result</code> có <code>overall_band</code>, 4 tiêu chí
                (Task 1: <code>task_achievement</code>; Task 2:{" "}
                <code>task_response</code>; cùng <code>coherence_cohesion</code>
                , <code>lexical_resource</code>,{" "}
                <code>grammatical_range_accuracy</code>), mỗi tiêu chí có band,
                strengths và band_reason; <code>paragraph_comments</code> trích
                đúng câu trong bài; <code>weaknesses</code> theo taxonomy Skill
                → Criterion → Sub-skill; <code>confidence</code> từ 0 tới 1. Mỗi
                job ghi <code>model_version</code>, <code>latency_ms</code> và{" "}
                <code>cost_usd</code>.
              </p>
              <ul className="aihub-list">
                {WEAKNESS_TAXONOMY.map((row) => (
                  <li key={row.criterion}>
                    <code>{row.criterion}</code>: {row.subSkills}
                  </li>
                ))}
              </ul>
              <p className="aihub-prose">
                Ví dụ đầy đủ:{" "}
                <Link href="/product/async-grading/api/get-job">
                  GET /v2/jobs/{"{job_id}"}
                </Link>
                .
              </p>
            </section>

            <section className="aihub-category" id="chat-luong">
              <div className="aihub-category-head">
                <h2 className="aihub-category-name">
                  6. Xem lại và độ khớp với giáo viên
                </h2>
              </div>
              <p className="aihub-prose">
                <code>needs_review</code> là true khi độ tin cậy dưới 0,6 hoặc
                bài quá ngắn, lạc đề. Lý do nằm trong{" "}
                <code>review_reasons</code>:
              </p>
              <ul className="aihub-list">
                {REVIEW_REASONS.map((reason) => (
                  <li key={reason}>
                    <code>{reason}</code> — {REVIEW_REASON_LABELS[reason]}
                  </li>
                ))}
              </ul>
              <p className="aihub-prose">
                Gửi điểm giáo viên chấm lại qua{" "}
                <Link href="/product/async-grading/api/create-override">
                  POST /v2/overrides
                </Link>
                .{" "}
                <Link href="/product/async-grading/api/quality-agreement">
                  GET /v2/quality/agreement
                </Link>{" "}
                báo tỷ lệ AI khớp giáo viên trong ±0,5 band, tổng và theo TR/TA,
                CC, LR, GRA, so với mốc 75% (tháng 12) và 85% (release). Console
                có cùng báo cáo ở mục Chất lượng chấm.
              </p>
            </section>
          </main>
        </div>
      </div>
    </div>
  );
}
