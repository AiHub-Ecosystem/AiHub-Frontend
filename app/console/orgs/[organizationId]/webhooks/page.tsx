import type { Metadata } from "next";
import { requirePageWebSession } from "@/lib/page-session";
import { WebhooksBody } from "@/components/console/webhooks-body";
import "../../../../aihub.css";
import "../../../../auth.css";
import "../../../../console.css";
import "../../../../console-operations.css";
import "../../../../console-shell.css";

export const metadata: Metadata = { title: "Webhooks — EduAI" };
export const dynamic = "force-dynamic";

export default async function OrganizationWebhooksPage({
  params,
}: PageProps<"/console/orgs/[organizationId]/webhooks">) {
  const { organizationId } = await params;
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/webhooks`
  );
  return <WebhooksBody organizationId={organizationId} />;
}
