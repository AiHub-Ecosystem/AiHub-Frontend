"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useConsoleOrganization } from "@/components/console/console-bodies";
import { organizationBase } from "@/components/console/console-nav";
import { ConsoleShell } from "@/components/console/console-shell";
import { IdentityReadinessNotice } from "@/components/organizations/identity-readiness-notice";
import { OrganizationIdentityDialog } from "@/components/organizations/organization-identity-dialog";
import { OrganizationRenameForm } from "@/components/organizations/organization-rename-form";
import { RosterUnavailable } from "@/components/organizations/roster-unavailable";
import { dpopFetch } from "@/lib/dpop-fetch";
import {
  auditActionLabel,
  type OrganizationAuditEvent,
} from "@/lib/organization-members";
import {
  membershipRoleLabel,
  organizationStatusLabel,
  type OrganizationMembership,
} from "@/lib/organizations";
import { isSandboxOrganization } from "@/lib/sandbox-organization";
import { WritingEmbedOriginsBody } from "@/components/console/writing-embed-origins-body";

export type SettingsTab = "general" | "audit" | "writing-embed-origins";

const time = (value: string) =>
  new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

function General({ organization }: { organization: OrganizationMembership }) {
  const owner =
    organization.status === "active" && organization.membershipRole === "owner";
  return (
    <div className="cx-grid cx-g2">
      <section aria-labelledby="settings-info" className="cx-card">
        <div className="cx-chead">
          <h2 id="settings-info">Thông tin</h2>
          {owner && (
            <OrganizationRenameForm
              name={organization.name}
              organizationId={organization.id}
            />
          )}
        </div>
        <dl className="cx-kv">
          <dt>Tên</dt>
          <dd>{organization.name}</dd>
          <dt>Organization ID</dt>
          <dd>
            <code>{organization.id}</code>
          </dd>
          <dt>Trạng thái</dt>
          <dd>{organizationStatusLabel(organization.status)}</dd>
          <dt>Vai trò của bạn</dt>
          <dd>{membershipRoleLabel(organization.membershipRole)}</dd>
          <dt>Dịch vụ được bật</dt>
          <dd>
            {organization.entitlements.length
              ? organization.entitlements.join(", ")
              : "Chưa có"}
          </dd>
        </dl>
      </section>
      <section aria-labelledby="settings-identity" className="cx-card">
        <div className="cx-chead">
          <h2 id="settings-identity">Xác thực người dùng</h2>
          {owner && (
            <OrganizationIdentityDialog
              organizationId={organization.id}
              organizationName={organization.name}
            />
          )}
        </div>
        <IdentityReadinessNotice compact organization={organization} />
        {organization.identityConfigured === true && (
          <p className="cx-sub">Đã bật xác minh Signed User Assertion.</p>
        )}
        {organization.identityConfigured === undefined && (
          <p className="cx-sub">
            Cấu hình issuer và JWKS để EduAI xác minh User Assertion có chữ ký.
          </p>
        )}
        {!owner && (
          <p className="cx-sub" style={{ marginTop: 8 }}>
            Chỉ owner cấu hình được xác thực người dùng.
          </p>
        )}
      </section>
    </div>
  );
}

function AuditLog({ organization }: { organization: OrganizationMembership }) {
  const [events, setEvents] = useState<OrganizationAuditEvent[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  async function fetchPage(after: string | null) {
    const query = new URLSearchParams({ limit: "50" });
    if (after) query.set("cursor", after);
    const response = await dpopFetch(
      `/app/api/organizations/${encodeURIComponent(organization.id)}/audit-events?${query}`,
      { cache: "no-store" }
    );
    if (!response.ok) throw new Error(String(response.status));
    const body = (await response.json()) as {
      data: { items: OrganizationAuditEvent[]; next_cursor: string | null };
    };
    return body.data;
  }

  function show(after: string | null) {
    return fetchPage(after).then(
      (page) => {
        setEvents((current) =>
          after ? [...current, ...page.items] : page.items
        );
        setCursor(page.next_cursor);
        setState("ready");
      },
      () => setState("failed")
    );
  }

  useEffect(() => {
    // The trail is read once per visit; "Tải thêm" pages through it.
    void show(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organization.id]);

  return (
    <section aria-labelledby="settings-audit" className="cx-card">
      <div className="cx-chead">
        <div>
          <h2 id="settings-audit">Audit log</h2>
          <div className="cx-sub">
            Thay đổi trên Organization, mới nhất trước. Người thực hiện ghi theo
            username.
          </div>
        </div>
      </div>
      {state === "failed" && (
        <p className="cx-alert cx-alert--err" role="alert">
          Chưa tải được audit log.
        </p>
      )}
      {state !== "failed" && events.length === 0 && state === "ready" && (
        <p className="cx-sub">Chưa có hoạt động nào.</p>
      )}
      {events.length > 0 && (
        <div className="cx-tscroll">
          <table className="cx-tbl">
            <thead>
              <tr>
                <th scope="col">Thời gian</th>
                <th scope="col">Người thực hiện</th>
                <th scope="col">Hành động</th>
                <th scope="col">Đối tượng</th>
                <th className="cx-r" scope="col">
                  Kết quả
                </th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.event_id}>
                  <td className="cx-num cx-muted">{time(event.occurred_at)}</td>
                  <td>{event.actor_username}</td>
                  <td>{auditActionLabel(event.action)}</td>
                  <td>
                    {event.target_label ? (
                      <code>{event.target_label}</code>
                    ) : (
                      <span className="cx-muted">—</span>
                    )}
                  </td>
                  <td className="cx-r">
                    <span
                      className={`cx-pill ${event.outcome === "applied" ? "cx-pill--soft-ok" : "cx-pill--err"}`}
                    >
                      {event.outcome === "applied"
                        ? "Đã áp dụng"
                        : "Bị từ chối"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {cursor && (
        <p style={{ marginTop: 14 }}>
          <button
            className="cx-btn"
            disabled={state === "loading"}
            onClick={() => {
              setState("loading");
              void show(cursor);
            }}
            type="button"
          >
            {state === "loading" ? "Đang tải…" : "Tải thêm"}
          </button>
        </p>
      )}
    </section>
  );
}

export function SettingsBody({
  organizationId,
  tab,
}: {
  organizationId: string;
  tab: SettingsTab;
}) {
  const { roster, organization, loading } = useConsoleOrganization(
    organizationId,
    (item) => !isSandboxOrganization(item.id)
  );
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  if (!organization) return null;
  const base = organizationBase(organization.id);
  const auditAllowed = ["owner", "admin"].includes(organization.membershipRole);
  const embedOriginsAllowed = organization.status === "active" && auditAllowed;

  return (
    <ConsoleShell
      description={`Thông tin, xác thực người dùng và lịch sử thay đổi của ${organization.name}.`}
      organization={organization}
      roster={roster}
      section="settings"
      title="Cài đặt"
    >
      <nav aria-label="Cài đặt" className="cx-tabsrow">
        <Link
          aria-current={tab === "general" ? "page" : undefined}
          href={`${base}/settings`}
        >
          Chung
        </Link>
        {auditAllowed && (
          <Link
            aria-current={tab === "audit" ? "page" : undefined}
            href={`${base}/settings?tab=audit`}
          >
            Audit log
          </Link>
        )}
        {embedOriginsAllowed && (
          <Link
            aria-current={tab === "writing-embed-origins" ? "page" : undefined}
            href={`${base}/settings?tab=writing-embed-origins`}
          >
            Writing iframe
          </Link>
        )}
      </nav>
      {tab === "audit" && auditAllowed ? (
        <AuditLog organization={organization} />
      ) : tab === "writing-embed-origins" && embedOriginsAllowed ? (
        <WritingEmbedOriginsBody organizationId={organization.id} />
      ) : (
        <General organization={organization} />
      )}
    </ConsoleShell>
  );
}
