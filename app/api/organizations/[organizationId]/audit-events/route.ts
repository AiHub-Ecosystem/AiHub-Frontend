import {
  pickQuery,
  readOrganizationResource,
  type OrganizationRouteContext,
} from "@/lib/organization-resource-bff";
import { parseAuditEvents } from "@/lib/organization-members";

/** Newest first; active owners and admins may read, even while suspended. */
export async function GET(request: Request, context: OrganizationRouteContext) {
  return readOrganizationResource(
    request,
    context,
    "audit-events",
    pickQuery(request, ["limit", "cursor", "outcome"]),
    parseAuditEvents,
    "AUDIT_EVENTS_UNAVAILABLE"
  );
}
