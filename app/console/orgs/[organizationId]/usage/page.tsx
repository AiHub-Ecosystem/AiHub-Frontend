import type { Metadata } from "next";
import { requirePageWebSession } from "@/lib/page-session";
import { UsageBody } from "@/components/console/usage-body";
import "../../../../aihub.css";
import "../../../../auth.css";
import "../../../../console.css";
import "../../../../console-operations.css";
import "../../../../console-shell.css";

export const metadata: Metadata = { title: "Usage — EduAI" };
export const dynamic = "force-dynamic";

export default async function OrganizationUsagePage({
  params,
}: PageProps<"/console/orgs/[organizationId]/usage">) {
  const { organizationId } = await params;
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/usage`
  );
  return <UsageBody organizationId={organizationId} />;
}
