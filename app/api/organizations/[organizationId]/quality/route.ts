import {
  previewAgreementReport,
  previewReviewQueue,
} from "@/data/console-preview";
import { lowConfidenceQueue } from "@/lib/grading-quality";
import {
  authorizeOrganizationPreview,
  previewJson,
} from "@/lib/organization-preview-bff";

type RouteContext = { params: Promise<{ organizationId: string }> };

/**
 * Preview in the grader's shapes: `GET /v2/quality/agreement` and
 * `GET /v2/jobs?needs_review=true`, neither in the pinned contract (ADR-0027).
 */
export async function GET(request: Request, context: RouteContext) {
  const { organizationId } = await context.params;
  const access = await authorizeOrganizationPreview(
    request,
    organizationId,
    "member"
  );
  if (access.response) return access.response;
  return previewJson({
    agreement: previewAgreementReport(),
    review_queue: lowConfidenceQueue(previewReviewQueue(new Date())),
  });
}
