import type { Metadata } from "next";
import { requirePageWebSession } from "@/lib/page-session";
import { PlaygroundBody } from "@/components/console/playground-body";
import "../../../../aihub.css";
import "../../../../auth.css";
import "../../../../api-keys.css";
import "../../../../quickstart.css";
import "../../../../console.css";
import "../../../../console-shell.css";
import "../../../../console-lms.css";

export const metadata: Metadata = { title: "Playground — EduAI" };
export const dynamic = "force-dynamic";

export default async function OrganizationPlaygroundPage({
  params,
}: PageProps<"/console/orgs/[organizationId]/playground">) {
  const { organizationId } = await params;
  await requirePageWebSession(
    `/console/orgs/${encodeURIComponent(organizationId)}/playground`
  );
  return (
    <PlaygroundBody
      idempotencyKey={crypto.randomUUID()}
      organizationId={organizationId}
    />
  );
}
