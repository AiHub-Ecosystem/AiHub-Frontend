import type { Metadata } from "next";
import { requirePageWebSession } from "@/lib/page-session";
import { BillingBody } from "@/components/console/billing-body";
import "../../../../aihub.css";
import "../../../../auth.css";
import "../../../../console.css";
import "../../../../console-operations.css";
import "../../../../console-shell.css";

export const metadata: Metadata = { title: "Gói & thanh toán — EduAI" };
export const dynamic = "force-dynamic";

export default async function OrganizationBillingPage({
  params,
}: PageProps<"/console/orgs/[organizationId]/billing">) {
  const { organizationId } = await params;
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/billing`
  );
  return <BillingBody organizationId={organizationId} />;
}
