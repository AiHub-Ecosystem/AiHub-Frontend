"use client";

import type { ReactNode } from "react";
import { RetryButton } from "@/components/retry-button";
import { RosterUnavailable } from "@/components/organizations/roster-unavailable";
import { ConsoleShell } from "@/components/console/console-shell";
import type { ConsoleSection } from "@/components/console/console-nav";
import {
  useClientRedirect,
  useRoster,
} from "@/components/console/console-bodies";
import { useDpopJson } from "@/components/console/use-dpop-json";
import type { OrganizationMembership } from "@/lib/organizations";

/** A BFF payload for a page whose EduAI endpoint is not pinned yet. */
export type PreviewPayload<T> = { source: "preview" | "aihub"; data: T };

/** The same, for a page that may have no endpoint and so no data at all. */
export type OptionalPayload<T> =
  PreviewPayload<T> | { source: "unavailable"; data: null };

/**
 * Visible on every page built on preview data, so nobody mistakes the
 * numbers for their Organization's real usage, bills or deliveries.
 */
export function PreviewBadge() {
  return (
    <p className="ops-preview" role="note">
      <strong>Preview data</strong> — backend endpoint not yet available. Số
      liệu dưới đây là dữ liệu minh hoạ, không phải của Organization bạn.
    </p>
  );
}

export function useOrganizationPreview<T>(
  organizationId: string,
  canOpen: (organization: OrganizationMembership) => boolean,
  resource: string
) {
  const { roster, loading } = useRoster();
  const organization = roster?.find((item) => item.id === organizationId);
  const denied =
    !loading && !!roster && (!organization || !canOpen(organization));
  useClientRedirect(denied ? "/console/orgs/denied" : null);
  const { data, loading: dataLoading } = useDpopJson<OptionalPayload<T>>(
    `/app/api/organizations/${encodeURIComponent(organizationId)}/${resource}`
  );
  return { roster, organization, loading, denied, data, dataLoading };
}

/** The Console shell, preview badge and the page body, or the right empty state. */
export function OrganizationPreviewFrame<T>({
  state,
  section,
  title,
  description,
  unavailable,
  wide,
  children,
}: {
  state: ReturnType<typeof useOrganizationPreview<T>>;
  section: ConsoleSection;
  title: string;
  description?: string;
  /** Shown while EduAI has no endpoint for this page. */
  unavailable?: ReactNode;
  wide?: boolean;
  children: (data: T, organization: OrganizationMembership) => ReactNode;
}) {
  const { roster, organization, loading, denied, data, dataLoading } = state;
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  if (!organization || denied) return null;
  return (
    <ConsoleShell
      description={description}
      organization={organization}
      roster={roster}
      section={section}
      title={title}
      wide={wide}
    >
      {dataLoading ? null : data?.source === "unavailable" ? (
        unavailable
      ) : data ? (
        <>
          {data.source === "preview" && <PreviewBadge />}
          {children(data.data, organization)}
        </>
      ) : (
        <section className="cx-card" role="alert">
          <h2>Chưa tải được dữ liệu</h2>
          <p className="cx-sub">Vui lòng thử lại sau ít phút.</p>
          <RetryButton />
        </section>
      )}
    </ConsoleShell>
  );
}
