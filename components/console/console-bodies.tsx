"use client";

// These Console views share the same roster fetch and redirect hook. The
// Organization overview lives in overview-body.tsx.

import { useEffect } from "react";
import Link from "next/link";
import { ApiKeyManager } from "@/components/organizations/api-key-manager";
import { IdentityReadinessNotice } from "@/components/organizations/identity-readiness-notice";
import { OrganizationCreationForm } from "@/components/organizations/organization-creation-form";
import { OrganizationIdentityDialog } from "@/components/organizations/organization-identity-dialog";
import { ConsoleDirectoryShell } from "@/components/console/console-directory-shell";
import { ConsoleShell } from "@/components/console/console-shell";
import { RosterUnavailable } from "@/components/organizations/roster-unavailable";
import { RetryButton } from "@/components/retry-button";
import { SampleRequests } from "@/components/organizations/sample-requests";
import { apiKeyEnvironmentLabel } from "@/lib/api-keys";
import { parseOrganizationApiKeyList } from "@/lib/api-keys";
import {
  membershipRoleLabel,
  organizationDestination,
  organizationLanding,
  organizationStatusLabel,
  parseOrganizationRoster,
  shortOrganizationId,
  type OrganizationMembership,
} from "@/lib/organizations";
import { hasQuickstart } from "@/lib/sample-request";
import { useDpopJson } from "@/components/console/use-dpop-json";

export function useClientRedirect(path: string | null) {
  useEffect(() => {
    if (path) window.location.replace(path);
  }, [path]);
}

export function useRoster() {
  const { data, loading } = useDpopJson<unknown>(
    "/app/api/organizations/me/members"
  );
  return {
    roster: loading ? undefined : parseOrganizationRoster(data),
    loading,
  };
}

/**
 * The caller's membership in one Organization, or a redirect to the denied
 * page when they are not a member or their role cannot open this page.
 */
export function useConsoleOrganization(
  organizationId: string,
  canOpen: (organization: OrganizationMembership) => boolean = () => true
) {
  const { roster, loading } = useRoster();
  const found = roster?.find((item) => item.id === organizationId);
  const denied = !loading && !!roster && (!found || !canOpen(found));
  useClientRedirect(denied ? "/console/orgs/denied" : null);
  return { roster, organization: denied ? undefined : found, loading };
}

export function ConsoleRedirectBody({ next }: { next: string }) {
  const { roster, loading } = useRoster();
  const destination =
    !loading && roster
      ? next
        ? next.replace(/^\/app(?=\/|$)/u, "")
        : roster.length < 2
          ? organizationLanding(roster)
          : "/console/orgs"
      : null;
  useClientRedirect(destination);
  if (loading) return null;
  if (!roster)
    return (
      <main className="aihub auth-page console-page">
        <div className="aihub-shell">
          <h1 className="aihub-title">Console</h1>
          <p className="aihub-lede" role="alert">
            Không thể tải Organization. Vui lòng thử lại.
          </p>
          <Link className="aihub-cta" href="/console">
            Thử lại
          </Link>
        </div>
      </main>
    );
  return null;
}

export function OrgsBody() {
  const { roster, loading } = useRoster();
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  const duplicateNames = new Set(
    roster
      .filter((organization, index) =>
        roster.some(
          (other, otherIndex) =>
            index !== otherIndex &&
            other.name.trim().toLocaleLowerCase() ===
              organization.name.trim().toLocaleLowerCase()
        )
      )
      .map((organization) => organization.id)
  );

  return (
    <ConsoleDirectoryShell
      actions={<OrganizationCreationForm />}
      description="Quản lý Organization và mở workspace bạn cần."
      title="Organizations"
    >
      {roster.length ? (
        <ul aria-label="Organizations" className="cx-orglist">
          {roster.map((organization) => (
            <li key={organization.id}>
              <Link href={organizationDestination(organization)}>
                <span className="cx-orglist-name">
                  {organization.name}
                  {duplicateNames.has(organization.id) && (
                    <span className="cx-muted">
                      {shortOrganizationId(organization.id)}
                    </span>
                  )}
                </span>
                <span className="cx-orglist-meta">
                  <span>{membershipRoleLabel(organization.membershipRole)}</span>
                  <span>{organizationStatusLabel(organization.status)}</span>
                  <span aria-hidden="true">→</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <section className="cx-card">
          <h2>Chưa có Organization</h2>
          <p className="cx-sub">
            Bạn chưa tham gia Organization nào. Tạo Organization để bắt đầu.
          </p>
        </section>
      )}
    </ConsoleDirectoryShell>
  );
}

export function ApiKeysBody({ organizationId }: { organizationId: string }) {
  const { roster, loading } = useRoster();
  const organization = roster?.find((item) => item.id === organizationId);
  const denied =
    !loading &&
    (!organization ||
      organization.status !== "active" ||
      !["owner", "admin"].includes(organization.membershipRole));
  useClientRedirect(denied ? "/console/orgs/denied" : null);
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  if (!organization || denied) return null;

  return (
    <ConsoleShell
      actions={
        organization.membershipRole === "owner" && (
          <OrganizationIdentityDialog
            organizationId={organization.id}
            organizationName={organization.name}
          />
        )
      }
      description="Key để backend của bạn gọi EduAI. Mỗi key gắn với môi trường và scope; key chỉ hiện đầy đủ một lần khi tạo."
      organization={organization}
      roster={roster}
      section="api-keys"
      title="API Keys"
    >
      <IdentityReadinessNotice organization={organization} />
      <ApiKeyManager
        entitlements={organization.entitlements}
        identityConfigured={organization.identityConfigured}
        organizationId={organization.id}
      />
    </ConsoleShell>
  );
}

export function IdentityBody({
  organizationId,
  onboarding,
}: {
  organizationId: string;
  onboarding: boolean;
}) {
  const { roster, loading } = useRoster();
  const organization = roster?.find((item) => item.id === organizationId);
  const ownerRedirect =
    !loading && organization?.membershipRole === "owner"
      ? `/console/orgs/${encodeURIComponent(organization.id)}?identity=open${onboarding ? "&onboarding=1" : ""}`
      : null;
  useClientRedirect(
    !loading && roster && !organization ? "/console/orgs/denied" : ownerRedirect
  );
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  if (!organization || ownerRedirect) return null;
  return (
    <ConsoleShell
      description={
        organization.status === "suspended"
          ? "Identity configuration chỉ quản lý được khi Organization hoạt động."
          : organization.identityConfigured === false
            ? "Identity setup chưa hoàn tất. Nhờ owner cấu hình để bật user-scoped grading."
            : organization.identityConfigured === true
              ? "Organization đã lưu identity configuration đang hoạt động. Chỉ owner mới có thể xem hoặc quản lý chi tiết."
              : "Chỉ owner mới có thể xem hoặc quản lý identity configuration."
      }
      organization={organization}
      roster={roster}
      section="settings"
      title="User identity"
    >
      <Link href={`/console/orgs/${encodeURIComponent(organization.id)}`}>
        Quay lại Organization
      </Link>
    </ConsoleShell>
  );
}

function ApiKeysUnavailable() {
  return (
    <main className="aihub auth-page console-page">
      <div className="aihub-shell">
        <h1 className="aihub-title">Không thể tải API keys</h1>
        <p className="aihub-lede">
          Chưa tải được danh sách API key của Organization. Key của bạn không bị
          ảnh hưởng.
        </p>
        <RetryButton />
      </div>
    </main>
  );
}

export function QuickstartBody({
  organizationId,
  apiKeyId,
}: {
  organizationId: string;
  apiKeyId: string;
}) {
  const { roster, loading } = useRoster();
  const organization = roster?.find((item) => item.id === organizationId);
  const denied =
    !loading &&
    (!organization ||
      organization.status !== "active" ||
      !["owner", "admin"].includes(organization.membershipRole));
  useClientRedirect(denied ? "/console/orgs/denied" : null);
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  if (!organization || denied) return null;
  return (
    <QuickstartKeysBody
      organization={organization}
      roster={roster}
      apiKeyId={apiKeyId}
    />
  );
}

function QuickstartKeysBody({
  organization,
  roster,
  apiKeyId,
}: {
  organization: NonNullable<ReturnType<typeof useRoster>["roster"]>[number];
  roster: NonNullable<ReturnType<typeof useRoster>["roster"]>;
  apiKeyId: string;
}) {
  const { data: keysData, loading } = useDpopJson<unknown>(
    `/app/api/organizations/${encodeURIComponent(organization.id)}/api-keys`
  );
  const apiKeys = loading ? null : parseOrganizationApiKeyList(keysData);
  const apiKey = apiKeys?.find((key) => key.id === apiKeyId);
  const missingKey = !!apiKeys && (!apiKey || !hasQuickstart(apiKey));
  useClientRedirect(missingKey ? "/console/orgs" : null);
  if (loading) return null;
  if (!apiKeys) return <ApiKeysUnavailable />;
  if (!apiKey || missingKey) return null;
  const apiKeysPath = `/console/orgs/${encodeURIComponent(organization.id)}/api-keys`;

  return (
    <ConsoleShell
      description="Lệnh mẫu dựng sẵn cho key này: dán key, copy lệnh và chạy."
      organization={organization}
      roster={roster}
      section="api-keys"
      title={`${apiKey.name} · Quickstart`}
    >
      <nav aria-label="Breadcrumb" className="qs-breadcrumb">
        <Link href={apiKeysPath}>← API keys</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{apiKey.name}</span>
      </nav>
      <div className="qs-hero">
        <dl className="qs-facts">
          <div>
            <dt>Key prefix</dt>
            <dd>
              <code>{apiKey.key_prefix}</code>
            </dd>
          </div>
          <div>
            <dt>Môi trường</dt>
            <dd>
              {apiKey.allowed_environments.map((environment) => (
                <span
                  className={`qs-env qs-env--${environment}`}
                  key={environment}
                >
                  {apiKeyEnvironmentLabel(environment)}
                </span>
              ))}
            </dd>
          </div>
          <div>
            <dt>Scopes</dt>
            <dd>
              {apiKey.scopes.map((scope) => (
                <code className="qs-scope" key={scope}>
                  {scope}
                </code>
              ))}
            </dd>
          </div>
        </dl>
        {!apiKey.scopes.includes("writing.exercise") && (
          <p className="qs-callout qs-callout--info">
            API key đã tạo giữ nguyên các scope ban đầu. Muốn gọi Writing
            exercise, hãy tạo key mới có scope <code>writing.exercise</code>.
          </p>
        )}
        {apiKey.scopes.includes("writing.exercise") && (
          <p className="qs-callout qs-callout--info">
            Quickstart hiện chưa có lệnh mẫu cho các API Writing exercise.
          </p>
        )}
      </div>
      <SampleRequests
        apiKey={apiKey}
        idempotencyKey={crypto.randomUUID()}
        identityConfigured={organization.identityConfigured}
      />
    </ConsoleShell>
  );
}
