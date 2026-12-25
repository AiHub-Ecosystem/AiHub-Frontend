"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useConsoleOrganization } from "@/components/console/console-bodies";
import { EndpointPlayground } from "@/components/console/endpoint-playground";
import { organizationBase } from "@/components/console/console-nav";
import { ConsoleShell } from "@/components/console/console-shell";
import { useDpopJson } from "@/components/console/use-dpop-json";
import { RosterUnavailable } from "@/components/organizations/roster-unavailable";
import { SampleRequests } from "@/components/organizations/sample-requests";
import {
  CATALOG_GROUPS,
  callablePages,
  catalogPage,
} from "@/data/console-catalog";
import {
  apiKeyEnvironmentLabel,
  parseOrganizationApiKeyList,
} from "@/lib/api-keys";
import { canManageApiKeys } from "@/lib/organizations";
import { isSandboxOrganization } from "@/lib/sandbox-organization";
import { hasQuickstart } from "@/lib/sample-request";

/**
 * Picks one of the Organization's keys and shows its ready-to-run requests.
 * The Console never holds a raw key, so a request runs from the holder's own
 * shell (or the Demo, which takes a pasted key), not from this page.
 */
export function PlaygroundBody({
  organizationId,
  idempotencyKey,
}: {
  organizationId: string;
  idempotencyKey: string;
}) {
  const { roster, organization, loading } = useConsoleOrganization(
    organizationId,
    canManageApiKeys
  );
  const sandbox = isSandboxOrganization(organizationId);
  const { data, loading: keysLoading } = useDpopJson<unknown>(
    organization && !sandbox
      ? `/app/api/organizations/${encodeURIComponent(organizationId)}/api-keys`
      : null
  );
  const keys = useMemo(
    () => (parseOrganizationApiKeyList(data) ?? []).filter(hasQuickstart),
    [data]
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const firstPage = callablePages()[0];
  const [pageKey, setPageKey] = useState(
    `${firstPage.group}/${firstPage.skill}`
  );
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  if (!organization) return null;
  const selected = keys.find((key) => key.id === selectedId) ?? keys[0];
  const base = organizationBase(organization.id);

  return (
    <ConsoleShell
      actions={
        <Link className="cx-btn" href="/demo/scoring">
          Chạy trên Demo
        </Link>
      }
      description={
        sandbox
          ? "Chọn sản phẩm, gửi request và xem response mẫu. Key Sandbox đã được chọn sẵn."
          : "Thử gọi các API đang hoạt động ngay trên trang: chọn sản phẩm, dán API key, gửi request và xem response. Mặc định chạy trên Sandbox miễn phí."
      }
      organization={organization}
      roster={roster}
      section="playground"
      title="Playground"
      wide
    >
      <PlaygroundRunner
        onPageKey={setPageKey}
        organizationId={organization.id}
        pageKey={pageKey}
      />
      {!sandbox && <h2 className="cx-sect">Lệnh dựng sẵn cho key của bạn</h2>}
      {sandbox || keysLoading ? null : !data ? (
        <p className="cx-alert" role="alert">
          Chưa tải được danh sách API key. Vui lòng thử lại.
        </p>
      ) : !selected ? (
        <div className="cx-card">
          <h2>Chưa có key gọi được API chấm</h2>
          <p className="cx-sub">
            Tạo một key có scope <code>writing.grade</code> hoặc{" "}
            <code>speaking.grade</code> để bắt đầu.
          </p>
          <p style={{ marginTop: 14 }}>
            <Link className="cx-btn cx-btn--p" href={`${base}/api-keys`}>
              + Tạo API key
            </Link>
          </p>
        </div>
      ) : (
        <>
          <div className="cx-card cx-mb">
            <label className="cx-field" htmlFor="pg-key">
              API key
              <select
                className="cx-inp"
                id="pg-key"
                onChange={(event) => setSelectedId(event.target.value)}
                value={selected.id}
              >
                {keys.map((key) => (
                  <option key={key.id} value={key.id}>
                    {key.name} · {key.key_prefix}… ·{" "}
                    {key.allowed_environments
                      .map(apiKeyEnvironmentLabel)
                      .join(", ")}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <SampleRequests
            apiKey={selected}
            identityConfigured={organization.identityConfigured}
            idempotencyKey={idempotencyKey}
            key={selected.id}
          />
        </>
      )}
    </ConsoleShell>
  );
}

/** The product picker and runner shared by every callable page. */
function PlaygroundRunner({
  organizationId,
  pageKey,
  onPageKey,
}: {
  organizationId: string;
  pageKey: string;
  onPageKey: (value: string) => void;
}) {
  const [group, skill] = pageKey.split("/");
  const page = catalogPage(group, skill);
  const callable = callablePages();
  return (
    <>
      <div className="cx-card cx-mb">
        <label className="cx-field" htmlFor="pg-product">
          Sản phẩm
          <select
            className="cx-inp"
            id="pg-product"
            onChange={(event) => onPageKey(event.target.value)}
            value={pageKey}
          >
            {CATALOG_GROUPS.map((item) => (
              <optgroup key={item.slug} label={item.title}>
                {callable
                  .filter((entry) => entry.group === item.slug)
                  .map((entry) => (
                    <option
                      key={entry.skill}
                      value={`${entry.group}/${entry.skill}`}
                    >
                      {entry.title}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
      {page && (
        <EndpointPlayground
          canCreateKeys
          endpoints={page.endpoints}
          key={pageKey}
          organizationId={organizationId}
        />
      )}
    </>
  );
}
