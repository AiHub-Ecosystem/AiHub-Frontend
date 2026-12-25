import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePageWebSession } from "@/lib/page-session";
import { SkillBody } from "@/components/console/skill-body";
import { catalogGroup, catalogPage } from "@/data/console-catalog";
import "../../../../../../aihub.css";
import "../../../../../../auth.css";
import "../../../../../../console.css";
import "../../../../../../console-shell.css";
import "../../../../../../console-lms.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/console/orgs/[organizationId]/ielts/[group]/[skill]">): Promise<Metadata> {
  const { group, skill } = await params;
  const page = catalogPage(group, skill);
  return {
    title: page
      ? `${page.title} · ${catalogGroup(group)?.title} — EduAI`
      : "Sản phẩm — EduAI",
  };
}

export default async function OrganizationSkillPage({
  params,
  searchParams,
}: PageProps<"/console/orgs/[organizationId]/ielts/[group]/[skill]">) {
  const { organizationId, group, skill } = await params;
  const page = catalogPage(group, skill);
  if (!page) notFound();
  const { endpoint } = await searchParams;
  const endpointId = page.endpoints.find((item) => item.id === endpoint)?.id;
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/ielts/${page.group}/${page.skill}${endpointId ? `?endpoint=${endpointId}` : ""}`
  );
  return (
    <SkillBody
      endpointId={endpointId}
      organizationId={organizationId}
      page={page}
    />
  );
}
