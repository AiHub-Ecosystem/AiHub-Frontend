import { randomBytes } from "node:crypto";
import { previewTopUp } from "@/data/console-preview";
import { TOP_UP_AMOUNTS_VND } from "@/lib/billing";
import {
  authorizeOrganizationPreview,
  previewJson,
  previewNoStore,
  readSmallJson,
} from "@/lib/organization-preview-bff";

type RouteContext = { params: Promise<{ organizationId: string }> };

/**
 * Preview: returns VietQR bank-transfer instructions with placeholder bank
 * details. Nothing is recorded, so no transfer can be matched (ADR-0027).
 */
export async function POST(request: Request, context: RouteContext) {
  const { organizationId } = await context.params;
  const access = await authorizeOrganizationPreview(
    request,
    organizationId,
    "manager",
    { mutation: true }
  );
  if (access.response) return access.response;
  const body = await readSmallJson(request);
  const amount = body?.amount_vnd;
  if (
    typeof amount !== "number" ||
    !(TOP_UP_AMOUNTS_VND as readonly number[]).includes(amount)
  )
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 400, headers: previewNoStore }
    );
  const reference = randomBytes(3).toString("hex");
  return previewJson(
    previewTopUp(access.organization.id, amount, new Date(), reference),
    201
  );
}
