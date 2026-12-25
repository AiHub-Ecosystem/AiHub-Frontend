"use client";

import { useState } from "react";
import {
  OrganizationPreviewFrame,
  useOrganizationPreview,
  type PreviewPayload,
} from "@/components/console/organization-preview";
import { canManageBilling } from "@/lib/organizations";
import type {
  BillingOverview,
  TopUpInstructions,
} from "@/data/console-preview";
import { formatVnd, renewalReminder, TOP_UP_AMOUNTS_VND } from "@/lib/billing";
import { dpopFetch } from "@/lib/dpop-fetch";

const date = (value: string) =>
  new Date(value).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

function TopUp({ organizationId }: { organizationId: string }) {
  const [amount, setAmount] = useState<number>(TOP_UP_AMOUNTS_VND[1]);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [instructions, setInstructions] = useState<TopUpInstructions | null>(
    null
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setFailed(false);
    try {
      const response = await dpopFetch(
        `/app/api/organizations/${encodeURIComponent(organizationId)}/billing/top-ups`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ amount_vnd: amount }),
        }
      );
      if (!response.ok) throw new Error(String(response.status));
      setInstructions(
        ((await response.json()) as PreviewPayload<TopUpInstructions>).data
      );
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby="billing-topup-title"
      className="org-card ops-card"
    >
      <h2 id="billing-topup-title">Thanh toán bằng chuyển khoản VietQR</h2>
      <form className="ops-inline-form" onSubmit={submit}>
        <label>
          Số tiền
          <select
            onChange={(event) => setAmount(Number(event.target.value))}
            value={amount}
          >
            {TOP_UP_AMOUNTS_VND.map((value) => (
              <option key={value} value={value}>
                {formatVnd(value)}
              </option>
            ))}
          </select>
        </label>
        <button className="auth-submit" disabled={pending} type="submit">
          {pending ? "Đang tạo…" : "Tạo hướng dẫn chuyển khoản"}
        </button>
      </form>
      {failed && (
        <p className="ops-alert ops-alert--error" role="alert">
          Chưa tạo được hướng dẫn chuyển khoản. Vui lòng thử lại.
        </p>
      )}
      {instructions && (
        <div className="ops-transfer" aria-live="polite">
          <p className="ops-alert ops-alert--warn">
            Thông tin ngân hàng dưới đây là giá trị giữ chỗ —{" "}
            <strong>không chuyển tiền</strong> cho tới khi EduAI công bố tài
            khoản thật.
          </p>
          <div aria-label="Mã VietQR (giữ chỗ)" className="ops-qr" role="img">
            QR
          </div>
          <dl className="org-facts">
            <div>
              <dt>Ngân hàng</dt>
              <dd>{instructions.bank_name}</dd>
            </div>
            <div>
              <dt>Số tài khoản</dt>
              <dd>
                <code>{instructions.account_number}</code>
              </dd>
            </div>
            <div>
              <dt>Chủ tài khoản</dt>
              <dd>{instructions.account_name}</dd>
            </div>
            <div>
              <dt>Số tiền</dt>
              <dd>{formatVnd(instructions.amount_vnd)}</dd>
            </div>
            <div>
              <dt>Nội dung chuyển khoản</dt>
              <dd>
                <code>{instructions.transfer_memo}</code>
              </dd>
            </div>
            <div>
              <dt>Hiệu lực tới</dt>
              <dd>
                {new Date(instructions.expires_at).toLocaleString("vi-VN")}
              </dd>
            </div>
          </dl>
          <p className="org-card-text">
            Giữ nguyên nội dung chuyển khoản: nó chứa ID Organization để EduAI
            ghi nhận đúng khoản thanh toán.
          </p>
        </div>
      )}
    </section>
  );
}

export function BillingBody({ organizationId }: { organizationId: string }) {
  const state = useOrganizationPreview<BillingOverview>(
    organizationId,
    canManageBilling,
    "billing"
  );
  return (
    <OrganizationPreviewFrame
      description="Gói đang dùng, hạn gia hạn, hoá đơn và nạp credit qua chuyển khoản."
      section="billing"
      state={state}
      title="Billing & Credit"
      unavailable={
        <div className="ops-stack">
          <section className="cx-card">
            <h2>Chưa có gói cước</h2>
            <p className="cx-sub">
              EduAI chưa mở bán gói trên Console, nên Organization này không có
              gói nào và không cần thanh toán gì ở đây.
            </p>
          </section>
          <section className="cx-card">
            <h2>Chưa có hoá đơn</h2>
            <p className="cx-sub">
              Hoá đơn sẽ hiện ở đây sau lần thanh toán đầu tiên.
            </p>
          </section>
        </div>
      }
    >
      {(billing, organization) => {
        const current = billing.plans.find(
          (plan) => plan.id === billing.current_plan_id
        );
        const reminder = renewalReminder(
          billing.renews_at,
          new Date(),
          billing.reminder_window_days
        );
        return (
          <div className="ops-stack">
            {reminder.showBanner && (
              <p
                className={`ops-alert ${reminder.state === "expired" ? "ops-alert--error" : "ops-alert--warn"}`}
                role="status"
              >
                {reminder.state === "expired"
                  ? `Gói ${current?.name ?? ""} đã hết hạn ngày ${date(billing.renews_at)}. Thanh toán để tiếp tục gọi API.`
                  : `Gói ${current?.name ?? ""} gia hạn sau ${reminder.daysLeft} ngày (${date(billing.renews_at)}). Chuyển khoản trước hạn để không bị gián đoạn.`}
              </p>
            )}
            <section
              aria-labelledby="billing-plans-title"
              className="org-card ops-card"
            >
              <h2 id="billing-plans-title">Gói dịch vụ</h2>
              <p className="org-card-text">
                Giá xem trước, chưa phải bảng giá chính thức.
              </p>
              <ul className="ops-plans">
                {billing.plans.map((plan) => (
                  <li
                    aria-current={
                      plan.id === billing.current_plan_id ? "true" : undefined
                    }
                    className="ops-plan"
                    key={plan.id}
                  >
                    <h3>
                      {plan.name}
                      {plan.id === billing.current_plan_id && (
                        <span className="org-badge org-badge--active">
                          Gói hiện tại
                        </span>
                      )}
                    </h3>
                    <p className="ops-plan-price">
                      {plan.monthly_price_vnd === 0
                        ? "Miễn phí"
                        : `${formatVnd(plan.monthly_price_vnd)} / tháng`}
                    </p>
                    <p>
                      {plan.monthly_call_limit.toLocaleString("vi-VN")} lượt gọi
                      / tháng
                    </p>
                    <p className="org-card-muted">{plan.overage_note}</p>
                  </li>
                ))}
              </ul>
              {current && (
                <p className="org-card-text">
                  Gia hạn tiếp theo: {date(billing.renews_at)}
                </p>
              )}
            </section>

            <TopUp organizationId={organization.id} />

            <section
              aria-labelledby="billing-invoices-title"
              className="org-card ops-card"
            >
              <h2 id="billing-invoices-title">Hoá đơn</h2>
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th scope="col">Số hoá đơn</th>
                      <th scope="col">Ngày</th>
                      <th scope="col">Nội dung</th>
                      <th scope="col">Số tiền</th>
                      <th scope="col">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {billing.invoices.map((invoice) => (
                      <tr key={invoice.id}>
                        <td>
                          <code>{invoice.id}</code>
                        </td>
                        <td>{date(invoice.issued_at)}</td>
                        <td>{invoice.description}</td>
                        <td>{formatVnd(invoice.amount_vnd)}</td>
                        <td>
                          <span
                            className={`ops-pill ops-pill--${invoice.status === "paid" ? "ok" : "warn"}`}
                          >
                            {invoice.status === "paid"
                              ? "Đã thanh toán"
                              : "Chờ thanh toán"}
                          </span>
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
