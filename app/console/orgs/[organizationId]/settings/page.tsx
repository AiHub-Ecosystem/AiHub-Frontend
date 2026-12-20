import type { Metadata } from "next";
import { requirePageWebSession } from "@/lib/page-session";
import { SettingsBody } from "@/components/console/settings-body";
import "../../../../aihub.css";
import "../../../../auth.css";
import "../../../../console.css";
import "../../../../console-shell.css";

export const metadata: Metadata = { title: "Cài đặt — EduAI" };
export const dynamic = "force-dynamic";

export default async function OrganizationSettingsPage({
  params,
  searchParams,
}: PageProps<"/console/orgs/[organizationId]/settings">) {
  const { organizationId } = await params;
  const tab = (await searchParams).tab === "audit" ? "audit" : "general";
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/settings${tab === "audit" ? "?tab=audit" : ""}`
  );
  return <SettingsBody organizationId={organizationId} tab={tab} />;
}
