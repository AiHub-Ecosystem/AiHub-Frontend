import type { Metadata } from "next";
import { requirePageWebSession } from "@/lib/page-session";
import { QualityBody } from "@/components/console/quality-body";
import "../../../../aihub.css";
import "../../../../auth.css";
import "../../../../console.css";
import "../../../../console-operations.css";
import "../../../../console-shell.css";

export const metadata: Metadata = { title: "Chất lượng chấm — EduAI" };
export const dynamic = "force-dynamic";

export default async function OrganizationQualityPage({
  params,
}: PageProps<"/console/orgs/[organizationId]/quality">) {
  const { organizationId } = await params;
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/quality`
  );
  return <QualityBody organizationId={organizationId} />;
}
