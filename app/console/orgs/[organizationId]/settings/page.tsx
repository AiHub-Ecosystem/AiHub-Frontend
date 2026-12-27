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
  const selectedTab = (await searchParams).tab;
  const tab =
    selectedTab === "audit" || selectedTab === "writing-embed-origins"
      ? selectedTab
      : "general";
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/settings${tab === "general" ? "" : `?tab=${tab}`}`
  );
  return <SettingsBody organizationId={organizationId} tab={tab} />;
}
