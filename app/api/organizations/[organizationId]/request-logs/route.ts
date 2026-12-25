import { sandboxRequestLogs } from "@/data/request-log-samples";
import {
  authorizeOrganizationPreview,
  previewJson,
  unavailableJson,
} from "@/lib/organization-preview-bff";
import { isSandboxOrganization } from "@/lib/sandbox-organization";

type RouteContext = { params: Promise<{ organizationId: string }> };

/**
 * EduAI has no request-log endpoint in the pinned contract yet (ADR-0027), so
 * only the Sandbox Organization has rows, and those are labelled samples.
 */
export async function GET(request: Request, context: RouteContext) {
  const { organizationId } = await context.params;
  const access = await authorizeOrganizationPreview(
    request,
    organizationId,
    "member"
  );
  if (access.response) return access.response;
  return isSandboxOrganization(organizationId)
    ? previewJson(sandboxRequestLogs(new Date()))
    : unavailableJson();
}
