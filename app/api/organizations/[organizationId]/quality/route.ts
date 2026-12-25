import {
  authorizeOrganizationPreview,
  unavailableJson,
} from "@/lib/organization-preview-bff";

type RouteContext = { params: Promise<{ organizationId: string }> };

/**
 * `GET /v2/quality/agreement` and `GET /v2/jobs?needs_review=true` are not in
 * the pinned contract yet (ADR-0027).
 */
export async function GET(request: Request, context: RouteContext) {
  const { organizationId } = await context.params;
  const access = await authorizeOrganizationPreview(
    request,
    organizationId,
    "member"
  );
  if (access.response) return access.response;
  return unavailableJson();
}
