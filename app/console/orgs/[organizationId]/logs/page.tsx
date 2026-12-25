import type { Metadata } from "next";
import { requirePageWebSession } from "@/lib/page-session";
import { LogsBody } from "@/components/console/logs-body";
import { findRequestId } from "@/lib/request-log";
import "../../../../aihub.css";
import "../../../../auth.css";
import "../../../../console.css";
import "../../../../console-operations.css";
import "../../../../console-shell.css";

export const metadata: Metadata = { title: "Logs — EduAI" };
export const dynamic = "force-dynamic";

export default async function OrganizationLogsPage({
  params,
  searchParams,
}: PageProps<"/console/orgs/[organizationId]/logs">) {
  const { organizationId } = await params;
  const { request_id: raw } = await searchParams;
  const requestId = typeof raw === "string" ? findRequestId(raw) : null;
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/logs${requestId ? `?request_id=${requestId}` : ""}`
  );
  return (
    <LogsBody
      key={requestId ?? ""}
      organizationId={organizationId}
      requestId={requestId}
    />
  );
}
