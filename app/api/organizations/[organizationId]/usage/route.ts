import { previewUsage } from "@/data/console-preview";
import {
  authorizeOrganizationPreview,
  previewJson,
} from "@/lib/organization-preview-bff";

type RouteContext = { params: Promise<{ organizationId: string }> };

/** Preview: EduAI has no usage endpoint in the pinned contract yet (ADR-0027). */
export async function GET(request: Request, context: RouteContext) {
  const { organizationId } = await context.params;
  const access = await authorizeOrganizationPreview(
    request,
    organizationId,
    "member"
  );
  if (access.response) return access.response;
  return previewJson(previewUsage(new Date()));
}
