import {
  authorizeOrganizationPreview,
  unavailableJson,
} from "@/lib/organization-preview-bff";

type RouteContext = { params: Promise<{ organizationId: string }> };

/** Credit, plan and payments are not in the pinned contract yet (ADR-0027). */
export async function GET(request: Request, context: RouteContext) {
  const { organizationId } = await context.params;
  const access = await authorizeOrganizationPreview(
    request,
    organizationId,
    "manager"
  );
  if (access.response) return access.response;
  return unavailableJson();
}
