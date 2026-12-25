"use client";

import { useEffect, useRef, useState } from "react";
import { CopyButton } from "@/components/console/copy-button";
import {
  OrganizationPreviewFrame,
  useOrganizationPreview,
  type PreviewPayload,
} from "@/components/console/organization-preview";
import {
  BILLING_ITEMS,
  CREDIT_COSTS,
  CREDITS_PER_SPEAKING_TEST,
  writingTask2Equivalent,
  type BillingItem,
} from "@/data/billing-plans";
import type {
  BillingOverview,
  TopUpInstructions,
} from "@/data/console-preview";
import { creditDaysLeft, formatVnd, renewalReminder } from "@/lib/billing";
import { dpopFetch } from "@/lib/dpop-fetch";
import { canManageBilling } from "@/lib/organizations";
import { isSandboxOrganization } from "@/lib/sandbox-organization";
import { quotaStatus } from "@/lib/usage-quota";

const date = (value: string) =>
  new Date(value).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
const number = (value: number) => value.toLocaleString("vi-VN");
const itemById = (id: BillingItem["id"]) =>
  BILLING_ITEMS.find((item) => item.id === id)!;

function CreditRules() {
  return (
    <section aria-labelledby="billing-rules-title" className="cx-card">
      <h2 id="billing-rules-title">Cách tính credit</h2>
      <p className="cx-sub">
        Số credit là ước tính cho mỗi lần gọi thành công, chưa được duyệt.
      </p>
      <div className="cx-bill-credits">
        {CREDIT_COSTS.map(({ group, items }) => (
          <table className="ops-table" key={group}>
            <thead>
              <tr>
                <th scope="col">{group}</th>
                <th scope="col">Credit</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.name}>
                  <th scope="row">{item.name}</th>
                  <td>{item.credits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
      <ul className="cx-bill-rules">
        <li>
          Bài thi Speaking 12 câu: khoảng {CREDITS_PER_SPEAKING_TEST} credit,
          gồm chấm 12 câu, 3 Part và tổng hợp cả bài.
        </li>
        <li>Kho đề, xem lại kết quả và tải file lên: không tính credit.</li>
        <li>Request lỗi hoặc gửi lại với cùng Idempotency-Key: không tính.</li>
        <li>Hết credit: EduAI chặn request mới, không tự thu thêm tiền.</li>
        <li>Gói dùng thử: một lần cho mỗi tài khoản.</li>
      </ul>
    </section>
  );
}

function CreditCard({
  billing,
  onBuyExtra,
  busy,
}: {
  billing: BillingOverview;
  onBuyExtra: () => void;
  busy: boolean;
}) {
  const { granted, used, used_last_7_days: lastWeek } = billing.credit;
  const quota = quotaStatus(used, granted);
  const days = creditDaysLeft(quota.remaining, lastWeek);
  const renewal = renewalReminder(billing.renews_at, new Date());
  return (
    <section aria-labelledby="billing-credit-title" className="cx-card">
      <div className="cx-chead">
        <h2 id="billing-credit-title">Credit còn lại</h2>
        <span className="cx-pill">
          Gói {itemById(billing.current_item_id).name}
        </span>
      </div>
      <p className="cx-bill-balance">
        {number(quota.remaining)} <span>/ {number(granted)} credit</span>
      </p>
      <div
        aria-labelledby="billing-credit-title"
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={Math.min(quota.percent, 100)}
        aria-valuetext={`Đã dùng ${quota.percent}%`}
        className={`ops-meter ops-meter--${quota.level}`}
        role="progressbar"
      >
        <span style={{ width: `${Math.min(quota.percent, 100)}%` }} />
      </div>
      <dl className="cx-bill-facts">
        <div>
          <dt>Đã dùng</dt>
          <dd>
            {number(used)} credit ({quota.percent}%)
          </dd>
        </div>
        <div>
          <dt>7 ngày qua</dt>
          <dd>{number(lastWeek)} credit</dd>
        </div>
        {days !== null && quota.level !== "exceeded" && (
          <div>
            <dt>Ước tính còn dùng được</dt>
            <dd>{days < 1 ? "Dưới 1 ngày" : `Khoảng ${days} ngày`}</dd>
          </div>
        )}
        <div>
          <dt>{renewal.state === "expired" ? "Đã hết hạn" : "Hết kỳ"}</dt>
          <dd>{date(billing.renews_at)}</dd>
        </div>
      </dl>
      {quota.level !== "ok" && (
        <div
          className={`cx-bill-alert cx-bill-alert--${quota.level}`}
          role="status"
        >
          <p>
            {quota.level === "exceeded"
              ? "Đã hết credit. EduAI đang chặn request mới cho tới khi bạn mua thêm."
              : `Đã dùng ${quota.percent}% credit. Khi hết, EduAI sẽ chặn request mới.`}
          </p>
          <button
            className="cx-btn cx-btn--sm"
            disabled={busy}
            onClick={onBuyExtra}
            type="button"
          >
            Mua thêm credit
          </button>
        </div>
      )}
      {renewal.showBanner && (
        <p className="cx-sub" role="status">
          {renewal.state === "expired"
            ? "Gói đã hết hạn. Mua gói để tiếp tục gọi production."
            : `Gói hết kỳ sau ${renewal.daysLeft} ngày. Nên chuyển khoản trước để không gián đoạn.`}
        </p>
      )}
    </section>
  );
}

type Order = { item: BillingItem; instructions: TopUpInstructions };

function OrderCard({ order, onClose }: { order: Order; onClose: () => void }) {
  const { item, instructions } = order;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [instructions.transfer_memo]);
  return (
    <section aria-labelledby="billing-order-title" className="cx-card">
      <div className="cx-chead">
        <h2 id="billing-order-title" ref={heading} tabIndex={-1}>
          Chuyển khoản: {item.name}, {number(item.credits)} credit
        </h2>
        <button className="cx-btn cx-btn--sm" onClick={onClose} type="button">
          Đóng
        </button>
      </div>
      <p className="cx-bill-alert cx-bill-alert--warning">
        <span>
          Tài khoản ngân hàng dưới đây là giá trị giữ chỗ.{" "}
          <strong>Không chuyển tiền.</strong>
        </span>
      </p>
      <div className="cx-bill-order">
        <div aria-label="Mã VietQR (giữ chỗ)" className="ops-qr" role="img">
          VietQR
        </div>
        <dl className="cx-bill-transfer">
          <div>
            <dt>Số tiền</dt>
            <dd>
              <strong>{formatVnd(instructions.amount_vnd)}</strong>
            </dd>
          </div>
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
            <dt>Nội dung</dt>
            <dd>
              <code>{instructions.transfer_memo}</code>
              <CopyButton text={instructions.transfer_memo} />
            </dd>
          </div>
          <div>
            <dt>Hiệu lực tới</dt>
            <dd>{new Date(instructions.expires_at).toLocaleString("vi-VN")}</dd>
          </div>
        </dl>
      </div>
      <p className="cx-sub">
        Giữ nguyên nội dung chuyển khoản để EduAI nhận đúng Organization. Credit
        được cộng sau khi EduAI xác nhận đã nhận tiền.
      </p>
    </section>
  );
}

function BillingContent({
  billing,
  organizationId,
}: {
  billing: BillingOverview;
  organizationId: string;
}) {
  const [pending, setPending] = useState<BillingItem["id"] | null>(null);
  const [failed, setFailed] = useState(false);
  const [order, setOrder] = useState<Order | null>(null);

  async function buy(item: BillingItem) {
    setPending(item.id);
    setFailed(false);
    setOrder(null);
    try {
      const response = await dpopFetch(
        `/app/api/organizations/${encodeURIComponent(organizationId)}/billing/top-ups`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ amount_vnd: item.price_vnd }),
        }
      );
      if (!response.ok) throw new Error(String(response.status));
      const { data } =
        (await response.json()) as PreviewPayload<TopUpInstructions>;
      setOrder({ item, instructions: data });
    } catch {
      setFailed(true);
    } finally {
      setPending(null);
    }
  }

  const extra = itemById("extra");
  return (
    <div className="cx-bill">
      <CreditCard
        billing={billing}
        busy={pending !== null}
        onBuyExtra={() => buy(extra)}
      />

      <section aria-labelledby="billing-plans-title" className="cx-card">
        <div className="cx-chead">
          <div>
            <h2 id="billing-plans-title">Mua gói</h2>
            <p className="cx-sub">
              Thanh toán bằng chuyển khoản VietQR. Giá dự kiến, chưa được duyệt.
            </p>
          </div>
        </div>
        <ul className="cx-bill-plans">
          {BILLING_ITEMS.map((item) => {
            const current = item.id === billing.current_item_id;
            return (
              <li aria-current={current ? "true" : undefined} key={item.id}>
                <h3>
                  {item.name}
                  {current && <span className="cx-pill">Đang dùng</span>}
                </h3>
                <p className="cx-bill-price">
                  {item.price_vnd === 0
                    ? "Miễn phí"
                    : formatVnd(item.price_vnd)}
                  <span>
                    {
                      {
                        free: "30 ngày",
                        monthly: "mỗi tháng",
                        once: "mỗi lần",
                      }[item.billed]
                    }
                  </span>
                </p>
                <p>{number(item.credits)} credit</p>
                <p className="cx-sub">
                  Khoảng {number(writingTask2Equivalent(item.credits))} bài Task
                  2
                </p>
                {item.price_vnd > 0 ? (
                  <button
                    aria-label={`${current ? "Gia hạn" : "Mua"} ${item.name}`}
                    className="cx-btn cx-btn--sm"
                    disabled={pending !== null}
                    onClick={() => buy(item)}
                    type="button"
                  >
                    {pending === item.id
                      ? "Đang tạo…"
                      : current
                        ? "Gia hạn"
                        : "Mua"}
                  </button>
                ) : (
                  <p className="cx-sub">Một lần cho mỗi tài khoản</p>
                )}
              </li>
            );
          })}
        </ul>
        {failed && (
          <p className="cx-param-err" role="alert">
            Chưa tạo được hướng dẫn chuyển khoản. Vui lòng thử lại.
          </p>
        )}
      </section>

      {order && <OrderCard onClose={() => setOrder(null)} order={order} />}

      <CreditRules />

      <section aria-labelledby="billing-payments-title" className="cx-card">
        <h2 id="billing-payments-title">Lịch sử thanh toán và hoá đơn</h2>
        {billing.payments.length === 0 ? (
          <p className="cx-sub">
            Hoá đơn sẽ hiện ở đây sau lần thanh toán đầu tiên.
          </p>
        ) : (
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Ngày</th>
                  <th scope="col">Nội dung</th>
                  <th scope="col">Credit</th>
                  <th scope="col">Số tiền</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Hoá đơn VAT</th>
                </tr>
              </thead>
              <tbody>
                {billing.payments.map((payment) => {
                  const item = itemById(payment.item_id);
                  const confirmed = payment.status === "confirmed";
                  return (
                    <tr key={payment.id}>
                      <td>{date(payment.created_at)}</td>
                      <td>
                        {item.billed === "once"
                          ? "Mua thêm credit"
                          : `Gói ${item.name}`}
                      </td>
                      <td>
                        {confirmed
                          ? `+${number(payment.credits)}`
                          : "Chưa cộng"}
                      </td>
                      <td>{formatVnd(payment.amount_vnd)}</td>
                      <td>
                        <span
                          className={`ops-pill ops-pill--${confirmed ? "ok" : "warn"}`}
                        >
                          {confirmed ? "Đã xác nhận" : "Chờ xác nhận"}
                        </span>
                      </td>
                      <td>
                        {payment.invoice_url ? (
                          <a download href={payment.invoice_url}>
                            Tải hoá đơn
                          </a>
                        ) : (
                          <span className="cx-muted">
                            {confirmed ? "Chưa phát hành" : "Sau khi xác nhận"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function BillingBody({ organizationId }: { organizationId: string }) {
  const state = useOrganizationPreview<BillingOverview>(
    organizationId,
    (organization) =>
      canManageBilling(organization) && !isSandboxOrganization(organization.id),
    "billing"
  );
  return (
    <OrganizationPreviewFrame
      description="Credit còn lại, mua gói bằng chuyển khoản và hoá đơn."
      section="billing"
      state={state}
      title="Billing & Credit"
      unavailable={
        <div className="cx-bill">
          <section className="cx-card">
            <h2>Chưa mở bán gói</h2>
            <p className="cx-sub">
              Bảng giá đang chờ duyệt, nên bạn chưa mua gói được ở đây. Khi mở
              bán, credit còn lại và các gói sẽ hiện ở trang này.
            </p>
          </section>
          <CreditRules />
          <section className="cx-card">
            <h2>Chưa có hoá đơn</h2>
            <p className="cx-sub">
              Hoá đơn sẽ hiện ở đây sau lần thanh toán đầu tiên.
            </p>
          </section>
        </div>
      }
    >
      {(billing, organization) => (
        <BillingContent billing={billing} organizationId={organization.id} />
      )}
    </OrganizationPreviewFrame>
  );
}
