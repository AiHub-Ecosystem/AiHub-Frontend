import { previewBilling } from "@/data/console-preview";
import {
  authorizeOrganizationPreview,
  previewJson,
} from "@/lib/organization-preview-bff";

type RouteContext = { params: Promise<{ organizationId: string }> };

/** Preview: plans, renewal and invoices are not in the pinned contract (ADR-0027). */
export async function GET(request: Request, context: RouteContext) {
  const { organizationId } = await context.params;
  const access = await authorizeOrganizationPreview(
    request,
    organizationId,
    "manager"
  );
  if (access.response) return access.response;
  return previewJson(previewBilling(new Date()));
}
