import {
  pickQuery,
  readOrganizationResource,
  type OrganizationRouteContext,
} from "@/lib/organization-resource-bff";
import { parseMemberList } from "@/lib/organization-members";

/** Active owners and admins may list members; EduAI refuses everyone else. */
export async function GET(request: Request, context: OrganizationRouteContext) {
  return readOrganizationResource(
    request,
    context,
    "members",
    pickQuery(request, ["status", "limit", "cursor"]),
    parseMemberList,
    "MEMBER_LIST_UNAVAILABLE"
  );
}
