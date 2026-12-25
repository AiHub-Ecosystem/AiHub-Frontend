"use client";

import Link from "next/link";
import { useConsoleOrganization } from "@/components/console/console-bodies";
import { ConsoleShell } from "@/components/console/console-shell";
import { EndpointPlayground } from "@/components/console/endpoint-playground";
import type { OptionalPayload } from "@/components/console/organization-preview";
import { productUsage } from "@/components/console/product-body";
import { useDpopJson } from "@/components/console/use-dpop-json";
import { RosterUnavailable } from "@/components/organizations/roster-unavailable";
import {
  CATALOG_STATUS_LABELS,
  catalogGroup,
  catalogSection,
  type CatalogPage,
} from "@/data/console-catalog";
import { consoleProduct } from "@/data/console-products";
import type { OrganizationUsage } from "@/data/console-preview";
import { canManageApiKeys } from "@/lib/organizations";

const number = (value: number) => value.toLocaleString("vi-VN");

/** Usage rows are keyed by the older product names; these pages map onto them. */
const USAGE_PRODUCT: Record<string, string> = {
  "cham-chua/writing": "writing",
  "cham-chua/speaking": "speaking",
  "bai-tap/writing": "exercise",
};

export function SkillBody({
  organizationId,
  page,
  endpointId,
}: {
  organizationId: string;
  page: CatalogPage;
  /** The endpoint to open first, from a link to it. */
  endpointId?: string;
}) {
  const { roster, organization, loading } =
    useConsoleOrganization(organizationId);
  const usageProduct = consoleProduct(
    USAGE_PRODUCT[`${page.group}/${page.skill}`] ?? ""
  );
  const { data: usagePayload } = useDpopJson<
    OptionalPayload<OrganizationUsage>
  >(
    organization && usageProduct && page.status !== "soon"
      ? `/app/api/organizations/${encodeURIComponent(organizationId)}/usage`
      : null
  );
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  if (!organization) return null;

  const group = catalogGroup(page.group)!;
  const enabled =
    page.entitlement === null ||
    organization.entitlements.includes(page.entitlement);
  const usage =
    usagePayload?.data && usageProduct
      ? productUsage(usageProduct, usagePayload.data)
      : null;
  return (
    <ConsoleShell
      actions={
        <Link className="cx-btn" href={page.docsHref}>
          Tài liệu
        </Link>
      }
      description={page.description}
      organization={organization}
      roster={roster}
      section={catalogSection(page.group, page.skill)}
      title={`${group.title} · ${page.title}`}
      wide
    >
      <p className="cx-meta">
        <span>
          <i aria-hidden="true" className={`cx-dot cx-dot--${page.status}`} />
          <b>{CATALOG_STATUS_LABELS[page.status]}</b>
        </span>
        {page.status !== "soon" && (
          <>
            {!enabled && (
              <span className="cx-pill cx-pill--plain cx-pill--warn">
                Chưa bật dịch vụ {page.entitlement} cho Organization này
              </span>
            )}
            <span>
              Lượt gọi trong kỳ:{" "}
              <b>
                {usage
                  ? `${number(usage.calls)} (${number(usage.errors)} lỗi)`
                  : "chưa có số liệu"}
              </b>
            </span>
            <span>
              Giá Production: <b>chưa công bố</b>
            </span>
          </>
        )}
      </p>

      {page.status === "soon" ? (
        <div className="cx-card">
          <h2>Sắp ra mắt</h2>
          <p className="cx-sub">
            {page.title} trong {group.title} chưa có API. Khi mở, các endpoint
            và Playground sẽ xuất hiện ở đây.
          </p>
        </div>
      ) : (
        <EndpointPlayground
          canCreateKeys={canManageApiKeys(organization)}
          endpoints={page.endpoints}
          initialEndpointId={endpointId}
          key={`${page.endpoints[0]?.id} ${endpointId ?? ""}`}
          organizationId={organization.id}
        />
      )}
    </ConsoleShell>
  );
}
