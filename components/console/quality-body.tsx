"use client";

import {
  OrganizationPreviewFrame,
  useOrganizationPreview,
} from "@/components/console/organization-preview";
import {
  AGREEMENT_KEY_LABELS,
  AGREEMENT_KEYS,
  REVIEW_REASON_LABELS,
  type AgreementReport,
  type AgreementSample,
  type GradingJobSummary,
} from "@/lib/grader-contract";
import {
  formatRate,
  LOW_CONFIDENCE_THRESHOLD,
  passesGate,
} from "@/lib/grading-quality";

type QualityData = {
  agreement: AgreementReport;
  review_queue: GradingJobSummary[];
};

function Verdict({ pass }: { pass: boolean }) {
  return (
    <span className={`ops-pill ops-pill--${pass ? "ok" : "error"}`}>
      {pass ? "Đạt" : "Chưa đạt"}
    </span>
  );
}

function SampleTable({
  title,
  id,
  sample,
  report,
}: {
  title: string;
  id: string;
  sample: AgreementSample;
  report: AgreementReport;
}) {
  return (
    <section aria-labelledby={id} className="org-card ops-card">
      <h2 id={id}>
        {title} <span className="org-card-muted">(n = {sample.n})</span>
      </h2>
      <div className="ops-table-wrap">
        <table className="ops-table">
          <thead>
            <tr>
              <th scope="col">Tiêu chí</th>
              <th scope="col">Khớp ±{report.tolerance}</th>
              <th scope="col">
                Mục tiêu tháng 12 ({formatRate(report.gates.december_target)})
              </th>
              <th scope="col">Release ({formatRate(report.gates.release)})</th>
            </tr>
          </thead>
          <tbody>
            {AGREEMENT_KEYS.map((key) => {
              const rate = sample.match_rate[key];
              return (
                <tr key={key}>
                  <th scope="row">{AGREEMENT_KEY_LABELS[key]}</th>
                  <td>{formatRate(rate)}</td>
                  <td>
                    <Verdict
                      pass={passesGate(rate, report.gates.december_target)}
                    />
                  </td>
                  <td>
                    <Verdict pass={passesGate(rate, report.gates.release)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="org-card-text">
        Kết luận theo band Overall: mục tiêu tháng 12{" "}
        <Verdict pass={sample.passes_december_target} /> · release{" "}
        <Verdict pass={sample.passes_release} />
      </p>
    </section>
  );
}

export function QualityBody({ organizationId }: { organizationId: string }) {
  const state = useOrganizationPreview<QualityData>(
    organizationId,
    () => true,
    "quality"
  );
  return (
    <OrganizationPreviewFrame
      description="Độ khớp band giữa EduAI và giám khảo, và các bài cần người xem lại."
      section="quality"
      state={state}
      title="Chất lượng chấm"
    >
      {({ agreement, review_queue }) => (
        <div className="ops-stack">
          <p className="org-card-text">
            Tỷ lệ AI và giáo viên chấm lệch nhau không quá ±
            {agreement.tolerance} band, tính trên điểm giáo viên sửa (override)
            và trên bộ eval cố định.
          </p>
          <SampleTable
            id="quality-overrides-title"
            report={agreement}
            sample={agreement.overrides}
            title="Theo override của giáo viên"
          />
          <SampleTable
            id="quality-eval-title"
            report={agreement}
            sample={agreement.eval_set}
            title="Theo bộ eval 100 bài"
          />
          <section
            aria-labelledby="quality-queue-title"
            className="org-card ops-card"
          >
            <h2 id="quality-queue-title">Hàng chờ giáo viên xem lại</h2>
            <p className="org-card-text">
              Job có <code>needs_review = true</code>: độ tin cậy dưới{" "}
              {LOW_CONFIDENCE_THRESHOLD}, bài quá ngắn hoặc có thể lạc đề. Thấp
              nhất xếp trước.
            </p>
            {review_queue.length === 0 ? (
              <p className="org-card-text">Không có job nào cần xem lại.</p>
            ) : (
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th scope="col">Job</th>
                      <th scope="col">Task</th>
                      <th scope="col">Band</th>
                      <th scope="col">Độ tin cậy</th>
                      <th scope="col">Lý do</th>
                    </tr>
                  </thead>
                  <tbody>
                    {review_queue.map((job) => (
                      <tr key={job.job_id}>
                        <td>
                          <code>{job.job_id}</code>
                        </td>
                        <td>{job.task === "task1" ? "Task 1" : "Task 2"}</td>
                        <td>{job.overall_band ?? "—"}</td>
                        <td>
                          {job.confidence === null
                            ? "—"
                            : job.confidence.toLocaleString("vi-VN", {
                                minimumFractionDigits: 2,
                              })}
                        </td>
                        <td>
                          {job.review_reasons
                            .map((reason) => REVIEW_REASON_LABELS[reason])
                            .join(", ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </OrganizationPreviewFrame>
  );
}
