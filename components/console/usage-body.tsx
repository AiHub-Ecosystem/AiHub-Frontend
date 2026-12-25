"use client";

import Link from "next/link";
import { organizationBase } from "@/components/console/console-nav";
import {
  OrganizationPreviewFrame,
  useOrganizationPreview,
} from "@/components/console/organization-preview";
import type { OrganizationUsage } from "@/data/console-preview";
import { canManageApiKeys } from "@/lib/organizations";
import { isSandboxOrganization } from "@/lib/sandbox-organization";
import { barHeights, quotaStatus } from "@/lib/usage-quota";

const number = (value: number) => value.toLocaleString("vi-VN");

function QuotaNotice({ level, percent }: { level: string; percent: number }) {
  if (level === "exceeded")
    return (
      <p className="ops-alert ops-alert--error" role="alert">
        Đã dùng hết hạn mức của gói. EduAI đang trả{" "}
        <code>429 QUOTA_EXCEEDED</code> cho lượt gọi mới — nâng gói hoặc chờ kỳ
        sau.
      </p>
    );
  if (level === "warning")
    return (
      <p className="ops-alert ops-alert--warn" role="status">
        Đã dùng {percent}% hạn mức. Khi chạm 100%, EduAI sẽ từ chối lượt gọi mới
        với <code>429 QUOTA_EXCEEDED</code>.
      </p>
    );
  return null;
}

export function UsageBody({ organizationId }: { organizationId: string }) {
  const state = useOrganizationPreview<OrganizationUsage>(
    organizationId,
    () => true,
    "usage"
  );
  const sandbox = isSandboxOrganization(organizationId);
  return (
    <OrganizationPreviewFrame
      description="Lượt gọi, hạn mức và latency theo endpoint và theo ngày."
      section="usage"
      state={state}
      title="Usage"
      unavailable={
        <section className="cx-card">
          <h2>{sandbox ? "Không giới hạn lượt" : "Chưa có số liệu usage"}</h2>
          <p className="cx-sub">
            {sandbox
              ? "Sandbox miễn phí và không giới hạn lượt, nên Console không đếm lượt gọi ở đây."
              : "Console chưa đọc được lượt gọi của Organization. Khi số liệu sẵn sàng, lượt gọi, lỗi và độ trễ sẽ hiện ở đây. Trong lúc chờ, hãy lưu request ID của mỗi lần gọi để EduAI tra giúp khi cần."}
          </p>
          {state.organization && canManageApiKeys(state.organization) && (
            <p style={{ marginTop: 14 }}>
              <Link
                className="cx-btn cx-btn--p"
                href={`${organizationBase(organizationId)}/playground`}
              >
                Mở Playground
              </Link>
            </p>
          )}
        </section>
      }
    >
      {(usage) => {
        const quota = quotaStatus(usage.used, usage.plan.monthly_call_limit);
        const heights = barHeights(usage.daily.map((day) => day.calls));
        return (
          <div className="ops-stack">
            <section
              aria-labelledby="usage-quota-title"
              className="org-card ops-card"
            >
              <h2 id="usage-quota-title">Hạn mức gói {usage.plan.name}</h2>
              <p className="org-card-text">
                {number(quota.used)} / {number(quota.limit)} lượt gọi (
                {usage.period.start} → {usage.period.end})
              </p>
              <div
                aria-label="Hạn mức đã dùng"
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={Math.min(quota.percent, 100)}
                className={`ops-meter ops-meter--${quota.level}`}
                role="progressbar"
              >
                <span style={{ width: `${Math.min(quota.percent, 100)}%` }} />
              </div>
              <p className="org-card-text">
                {quota.percent}% đã dùng · còn {number(quota.remaining)} lượt
              </p>
              <QuotaNotice level={quota.level} percent={quota.percent} />
            </section>

            <section
              aria-labelledby="usage-daily-title"
              className="org-card ops-card"
            >
              <h2 id="usage-daily-title">Lượt gọi theo ngày</h2>
              <ol aria-label="Lượt gọi theo ngày" className="ops-bars">
                {usage.daily.map((day, index) => (
                  <li
                    key={day.date}
                    title={`${day.date}: ${number(day.calls)} lượt`}
                  >
                    <span
                      aria-hidden="true"
                      className="ops-bar"
                      style={{
                        height: `${Math.max(heights[index] * 100, 2)}%`,
                      }}
                    />
                    <span className="ops-bar-label">{day.date.slice(5)}</span>
                    <span className="ops-sr">{`${day.date}: ${number(day.calls)} lượt`}</span>
                  </li>
                ))}
              </ol>
            </section>

            <section
              aria-labelledby="usage-endpoint-title"
              className="org-card ops-card"
            >
              <h2 id="usage-endpoint-title">Lượt gọi theo endpoint</h2>
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th scope="col">Endpoint</th>
                      <th scope="col">Lượt gọi</th>
                      <th scope="col">Lỗi</th>
                      <th scope="col">p90 latency</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.by_endpoint.map((row) => (
                      <tr key={`${row.method} ${row.path}`}>
                        <td>
                          <code>
                            {row.method} {row.path}
                          </code>
                        </td>
                        <td>{number(row.calls)}</td>
                        <td>{number(row.errors)}</td>
                        <td>
                          {(row.p90_latency_ms / 1000).toLocaleString("vi-VN")}{" "}
                          s
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        );
      }}
    </OrganizationPreviewFrame>
  );
}
