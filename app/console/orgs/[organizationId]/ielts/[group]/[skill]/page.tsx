import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePageWebSession } from "@/lib/page-session";
import { SkillBody } from "@/components/console/skill-body";
import { catalogGroup, catalogPage } from "@/data/console-catalog";
import "../../../../../../aihub.css";
import "../../../../../../auth.css";
import "../../../../../../console.css";
import "../../../../../../console-shell.css";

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
}: PageProps<"/console/orgs/[organizationId]/ielts/[group]/[skill]">) {
  const { organizationId, group, skill } = await params;
  const page = catalogPage(group, skill);
  if (!page) notFound();
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/ielts/${page.group}/${page.skill}`
  );
  return <SkillBody organizationId={organizationId} page={page} />;
}
