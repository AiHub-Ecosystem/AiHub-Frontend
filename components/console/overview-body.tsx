"use client";

import Link from "next/link";
import {
  useClientRedirect,
  useRoster,
} from "@/components/console/console-bodies";
import { ConsoleIcon } from "@/components/console/console-icon";
import {
  organizationBase,
  SKILL_ICONS,
} from "@/components/console/console-nav";
import {
  ConsoleShell,
  useAccountName,
} from "@/components/console/console-shell";
import type { OptionalPayload } from "@/components/console/organization-preview";
import { useDpopJson } from "@/components/console/use-dpop-json";
import { OrganizationIdentityDialog } from "@/components/organizations/organization-identity-dialog";
import { OrganizationRenameForm } from "@/components/organizations/organization-rename-form";
import { RosterUnavailable } from "@/components/organizations/roster-unavailable";
import {
  CATALOG_GROUPS,
  CATALOG_STATUS_LABELS,
  catalogGroup,
  catalogPath,
} from "@/data/console-catalog";
import type { OrganizationUsage } from "@/data/console-preview";
import { parseOrganizationApiKeyList } from "@/lib/api-keys";
import {
  auditActionLabel,
  type OrganizationAuditEvent,
} from "@/lib/organization-members";
import {
  canManageApiKeys,
  membershipRoleLabel,
  type OrganizationMembership,
} from "@/lib/organizations";
import { isSandboxOrganization } from "@/lib/sandbox-organization";
import { quotaStatus } from "@/lib/usage-quota";
import {
  overviewStats,
  quickstartSteps,
} from "@/components/console/overview-model";

const number = (value: number) => value.toLocaleString("vi-VN");
const time = (value: string) =>
  new Date(value).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });

function UsageEmpty({
  playgroundHref,
  sandbox,
}: {
  playgroundHref: string | null;
  sandbox: boolean;
}) {
  return (
    <div className="cx-card">
      <h2>{sandbox ? "Không giới hạn lượt" : "Chưa có số liệu lượt gọi"}</h2>
      <p className="cx-sub">
        {sandbox
          ? "Sandbox miễn phí và không giới hạn lượt, nên Console không đếm lượt gọi ở đây."
          : "Console chưa đọc được lượt gọi, độ trễ và chi phí của Organization. Khi số liệu sẵn sàng, chúng sẽ hiện ở đây."}
      </p>
      {playgroundHref && (
        <p style={{ marginTop: 14 }}>
          <Link className="cx-btn cx-btn--p" href={playgroundHref}>
            Gọi thử trên Playground
          </Link>
        </p>
      )}
    </div>
  );
}

function Stats({ usage }: { usage: OrganizationUsage }) {
  const stats = overviewStats(usage);
  const quota = quotaStatus(usage.used, usage.plan.monthly_call_limit);
  return (
    <div className="cx-grid cx-g4 cx-mb">
      <div className="cx-card">
        <div className="cx-lbl">Lượt chấm hôm nay</div>
        <div className="cx-val cx-num">{number(stats.today)}</div>
        <div className="cx-d">
          {stats.changePercent === null
            ? "Chưa đủ 7 ngày để so sánh"
            : `${stats.changePercent >= 0 ? "▲" : "▼"} ${Math.abs(stats.changePercent).toLocaleString("vi-VN")}% so với trung bình 7 ngày`}
        </div>
      </div>
      <div className="cx-card">
        <div className="cx-lbl">Hạn mức gói {usage.plan.name}</div>
        <div className="cx-val cx-num">
          {quota.percent}
          <small>%</small>
        </div>
        <div className="cx-d">
          {number(quota.used)} / {number(quota.limit)} lượt
        </div>
        <div className="cx-bar">
          <i style={{ width: `${Math.min(quota.percent, 100)}%` }} />
        </div>
      </div>
      <div className="cx-card">
        <div className="cx-lbl">Latency p90</div>
        <div className="cx-val cx-num">
          {(stats.p90LatencyMs / 1000).toLocaleString("vi-VN", {
            maximumFractionDigits: 1,
          })}
          <small>giây</small>
        </div>
        <div className="cx-d">Endpoint chậm nhất trong kỳ</div>
      </div>
      <div className="cx-card">
        <div className="cx-lbl">Tỷ lệ lỗi</div>
        <div className="cx-val cx-num">
          {stats.errorRatePercent.toLocaleString("vi-VN", {
            maximumFractionDigits: 2,
          })}
          <small>%</small>
        </div>
        <div className="cx-d">{number(stats.errors)} lỗi trong kỳ</div>
      </div>
    </div>
  );
}

function DailyChart({ usage }: { usage: OrganizationUsage }) {
  const peak = Math.max(1, ...usage.daily.map((day) => day.calls));
  return (
    <div className="cx-card cx-card--chart">
      <div className="cx-chead">
        <div>
          <h2>Lượt gọi theo ngày</h2>
          <div className="cx-sub">
            {usage.period.start} → {usage.period.end}
          </div>
        </div>
      </div>
      <ol aria-label="Lượt gọi theo ngày" className="cx-chart">
        {usage.daily.map((day) => (
          <li key={day.date} title={`${day.date}: ${number(day.calls)} lượt`}>
            <span
              aria-hidden="true"
              className="cx-chart-bar"
              style={{ height: `${Math.max((day.calls / peak) * 100, 2)}%` }}
            />
            <span className="cx-chart-label">{day.date.slice(8)}</span>
            <span className="cx-sr">{`${day.date}: ${number(day.calls)} lượt`}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Quickstart({
  organization,
  keyCount,
}: {
  organization: OrganizationMembership;
  keyCount: number | null;
}) {
  const steps = quickstartSteps(organization, keyCount);
  const done = steps.filter((step) => step.done).length;
  return (
    <div className="cx-card">
      <div className="cx-chead">
        <div>
          <h2>Bắt đầu nhanh</h2>
          <div className="cx-sub">Từ đăng ký tới lần gọi API đầu tiên</div>
        </div>
        <span className="cx-pill cx-pill--soft-ok">
          {done}/{steps.length}
        </span>
      </div>
      <ol aria-label="Các bước bắt đầu">
        {steps.map((step, index) => (
          <li
            className={`cx-step${step.done ? " is-done" : ""}`}
            key={step.title}
          >
            <span aria-hidden="true" className="cx-step-n">
              {step.done ? "✓" : index + 1}
            </span>
            <div>
              <div className="cx-step-t">
                {step.title}
                {step.done && <span className="cx-sr"> (đã xong)</span>}
              </div>
              {step.hint && <div className="cx-step-s">{step.hint}</div>}
            </div>
            {!step.done &&
              step.action &&
              (step.action.path.startsWith("?") ? (
                // A full load: the identity dialog only reads its open state on mount.
                <a
                  className="cx-btn cx-btn--sm"
                  href={`/app${organizationBase(organization.id)}${step.action.path}`}
                >
                  {step.action.label}
                </a>
              ) : (
                <Link
                  className="cx-btn cx-btn--sm"
                  href={
                    step.action.path.startsWith("/console")
                      ? step.action.path
                      : `${organizationBase(organization.id)}${step.action.path}`
                  }
                >
                  {step.action.label}
                </Link>
              ))}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Products({ organization }: { organization: OrganizationMembership }) {
  const base = organizationBase(organization.id);
  return (
    <div className="cx-card">
      <div className="cx-chead">
        <div>
          <h2>Sản phẩm</h2>
          <div className="cx-sub">
            Dịch vụ được bật:{" "}
            {organization.entitlements.length
              ? organization.entitlements.join(", ")
              : "chưa có"}
          </div>
        </div>
        <Link href="/docs">Tài liệu →</Link>
      </div>
      <ul>
        {CATALOG_GROUPS.flatMap((group) => group.pages).map((page) => {
          const enabled =
            page.entitlement === null ||
            organization.entitlements.includes(page.entitlement);
          const first = page.endpoints[0];
          return (
            <li className="cx-prow" key={`${page.group}/${page.skill}`}>
              <span
                aria-hidden="true"
                className={`cx-ic${page.status === "soon" ? " cx-ic--soon" : ""}`}
              >
                <ConsoleIcon name={SKILL_ICONS[page.skill]} />
              </span>
              <div>
                <div className="cx-prow-t">
                  {catalogGroup(page.group)?.title} · {page.title}
                  <span
                    className={`cx-pill ${page.status === "stable" ? "cx-pill--ok" : page.status === "beta" ? "cx-pill--beta" : ""}`}
                  >
                    {CATALOG_STATUS_LABELS[page.status]}
                  </span>
                  {page.status !== "soon" && !enabled && (
                    <span className="cx-pill cx-pill--warn">Chưa bật</span>
                  )}
                </div>
                {first && (
                  <div className="cx-api">
                    {first.method} {first.path}
                  </div>
                )}
              </div>
              <Link
                className="cx-go"
                href={catalogPath(base, page.group, page.skill)}
              >
                Mở →
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RecentActivity({
  organization,
}: {
  organization: OrganizationMembership;
}) {
  const allowed = ["owner", "admin"].includes(organization.membershipRole);
  const { data, loading } = useDpopJson<{
    data?: { items: OrganizationAuditEvent[] };
  }>(
    allowed
      ? `/app/api/organizations/${encodeURIComponent(organization.id)}/audit-events?limit=6`
      : null
  );
  const events = data?.data?.items;
  return (
    <div className="cx-card">
      <div className="cx-chead">
        <div>
          <h2>Hoạt động gần đây</h2>
          <div className="cx-sub">Thay đổi trên Organization, từ audit log</div>
        </div>
        {allowed && (
          <Link
            href={`${organizationBase(organization.id)}/settings?tab=audit`}
          >
            Xem tất cả →
          </Link>
        )}
      </div>
      {!allowed ? (
        <p className="cx-sub">Chỉ owner và admin xem được audit log.</p>
      ) : loading ? null : !events ? (
        <p className="cx-sub" role="status">
          Chưa tải được audit log.
        </p>
      ) : events.length === 0 ? (
        <p className="cx-sub">Chưa có hoạt động nào.</p>
      ) : (
        <div className="cx-tscroll">
          <table className="cx-tbl">
            <thead>
              <tr>
                <th scope="col">Thời gian</th>
                <th scope="col">Sự kiện</th>
                <th className="cx-r" scope="col">
                  Kết quả
                </th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.event_id}>
                  <td className="cx-mono cx-num cx-muted">
                    {time(event.occurred_at)}
                  </td>
                  <td>
                    <b>{event.actor_username}</b>{" "}
                    {auditActionLabel(event.action)}
                    {event.target_label && (
                      <>
                        {" "}
                        <code>{event.target_label}</code>
                      </>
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
    </div>
  );
}

export function OrganizationBody({
  organizationId,
  identityOpen,
  onboarding,
}: {
  organizationId: string;
  identityOpen: boolean;
  onboarding: boolean;
}) {
  const { roster, loading } = useRoster();
  const organization = roster?.find((item) => item.id === organizationId);
  const username = useAccountName();
  const manageKeys = !!organization && canManageApiKeys(organization);
  const { data: keysData, loading: keysLoading } = useDpopJson<unknown>(
    manageKeys
      ? `/app/api/organizations/${encodeURIComponent(organizationId)}/api-keys`
      : null
  );
  const { data: usagePayload, loading: usageLoading } = useDpopJson<
    OptionalPayload<OrganizationUsage>
  >(
    organization
      ? `/app/api/organizations/${encodeURIComponent(organizationId)}/usage`
      : null
  );
  useClientRedirect(
    !loading && roster && !organization ? "/console/orgs/denied" : null
  );
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  if (!organization) return null;

  const isActiveOwner =
    organization.status === "active" && organization.membershipRole === "owner";
  const keys =
    manageKeys && !keysLoading ? parseOrganizationApiKeyList(keysData) : null;
  const activeKeys = keys
    ? keys.filter((key) => key.status === "active").length
    : null;
  const usage = usagePayload?.data ?? null;
  const base = organizationBase(organization.id);
  const sandbox = isSandboxOrganization(organization.id);

  return (
    <ConsoleShell
      actions={
        <>
          {isActiveOwner && (
            <>
              <OrganizationRenameForm
                name={organization.name}
                organizationId={organization.id}
              />
              {identityOpen && (
                <OrganizationIdentityDialog
                  defaultOpen
                  onboarding={onboarding}
                  organizationId={organization.id}
                  organizationName={organization.name}
                />
              )}
            </>
          )}
          {manageKeys && (
            <>
              <Link className="cx-btn" href={`${base}/playground`}>
                Mở Playground
              </Link>
              {!sandbox && (
                <Link className="cx-btn cx-btn--p" href={`${base}/api-keys`}>
                  + Tạo API key
                </Link>
              )}
            </>
          )}
        </>
      }
      description={
        sandbox ? (
          "Nơi gọi thử EduAI với dữ liệu mẫu trước khi tạo Organization của bạn."
        ) : (
          <>
            Organization <b>{organization.name}</b> · Vai trò:{" "}
            {membershipRoleLabel(organization.membershipRole)} ·{" "}
            <code>{organization.id}</code>
          </>
        )
      }
      organization={organization}
      roster={roster}
      section="overview"
      title={username ? `Chào ${username} 👋` : organization.name}
    >
      {!usageLoading && !usagePayload && (
        <p className="cx-alert cx-mb" role="status">
          Chưa tải được số liệu usage.
        </p>
      )}
      {usage && <Stats usage={usage} />}
      <div className="cx-grid cx-g21 cx-mb">
        {usage ? (
          <DailyChart usage={usage} />
        ) : usagePayload?.source === "unavailable" ? (
          <UsageEmpty
            sandbox={sandbox}
            playgroundHref={manageKeys ? `${base}/playground` : null}
          />
        ) : (
          <div />
        )}
        <Quickstart keyCount={activeKeys} organization={organization} />
      </div>
      <div className="cx-grid cx-g2">
        <Products organization={organization} />
        {!sandbox && <RecentActivity organization={organization} />}
      </div>
    </ConsoleShell>
  );
}
