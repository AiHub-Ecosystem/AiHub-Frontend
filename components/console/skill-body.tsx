"use client";

import Link from "next/link";
import { useConsoleOrganization } from "@/components/console/console-bodies";
import { ConsoleShell, PreviewPill } from "@/components/console/console-shell";
import { EndpointPlayground } from "@/components/console/endpoint-playground";
import type { PreviewPayload } from "@/components/console/organization-preview";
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
}: {
  organizationId: string;
  page: CatalogPage;
}) {
  const { roster, organization, loading } =
    useConsoleOrganization(organizationId);
  const usageProduct = consoleProduct(
    USAGE_PRODUCT[`${page.group}/${page.skill}`] ?? ""
  );
  const { data: usagePayload } = useDpopJson<PreviewPayload<OrganizationUsage>>(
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
  const scopes = [
    ...new Set(page.endpoints.flatMap((endpoint) => endpoint.scopes)),
  ];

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
    >
      <div className="cx-grid cx-g3 cx-mb">
        <div className="cx-card">
          <div className="cx-lbl">Trạng thái</div>
          <div className="cx-val" style={{ fontSize: 20 }}>
            {CATALOG_STATUS_LABELS[page.status]}
          </div>
          <div className="cx-d">
            {page.status === "soon"
              ? "Chưa mở cho Organization nào"
              : enabled
                ? `Đã bật cho ${organization.name}`
                : `Chưa bật dịch vụ "${page.entitlement}" cho Organization này`}
          </div>
        </div>
        <div className="cx-card">
          <div className="cx-lbl">
            Lượt gọi trong kỳ {usage && <PreviewPill />}
          </div>
          <div className="cx-val cx-num">
            {usage ? number(usage.calls) : "—"}
          </div>
          <div className="cx-d">
            {usage ? `${number(usage.errors)} lỗi` : "Chưa có số liệu"}
          </div>
        </div>
        <div className="cx-card">
          <div className="cx-lbl">Scope cần có</div>
          <div className="cx-d">
            {scopes.length
              ? scopes.map((scope) => <code key={scope}>{scope} </code>)
              : "Không cần API key"}
          </div>
        </div>
      </div>

      {page.status === "soon" ? (
        <div className="cx-card">
          <h2>Sắp ra mắt</h2>
          <p className="cx-sub">
            {page.title} trong {group.title} chưa có API. Khi mở, các endpoint
            và Playground sẽ xuất hiện ở đây.
          </p>
        </div>
      ) : (
        <EndpointPlayground endpoints={page.endpoints} key={page.endpoints[0]?.id} />
      )}
    </ConsoleShell>
  );
}
