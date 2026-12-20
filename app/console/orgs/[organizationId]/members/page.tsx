import type { Metadata } from "next";
import { requirePageWebSession } from "@/lib/page-session";
import { MembersBody } from "@/components/console/members-body";
import "../../../../aihub.css";
import "../../../../auth.css";
import "../../../../console.css";
import "../../../../console-shell.css";

export const metadata: Metadata = { title: "Thành viên — EduAI" };
export const dynamic = "force-dynamic";

export default async function OrganizationMembersPage({
  params,
}: PageProps<"/console/orgs/[organizationId]/members">) {
  const { organizationId } = await params;
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/members`
  );
  return <MembersBody organizationId={organizationId} />;
}
