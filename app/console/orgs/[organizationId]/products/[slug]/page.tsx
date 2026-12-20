import { notFound, redirect } from "next/navigation";
import { requirePageWebSession } from "@/lib/page-session";
import { LEGACY_PRODUCT_TARGETS, catalogPath } from "@/data/console-catalog";
import { organizationBase } from "@/components/console/console-nav";

export const dynamic = "force-dynamic";

/**
 * The product pages moved under /ielts/<group>/<skill>. Saved links keep
 * working: each old slug lands on the page that replaced it, and the retired
 * roadmap page lands on the Organization overview.
 */
export default async function LegacyProductPage({
  params,
}: PageProps<"/console/orgs/[organizationId]/products/[slug]">) {
  const { organizationId, slug } = await params;
  if (!Object.hasOwn(LEGACY_PRODUCT_TARGETS, slug)) notFound();
  const base = organizationBase(organizationId);
  await requirePageWebSession(`${base}/products/${slug}`);
  const target = LEGACY_PRODUCT_TARGETS[slug];
  redirect(target ? catalogPath(base, target.group, target.skill) : base);
}
