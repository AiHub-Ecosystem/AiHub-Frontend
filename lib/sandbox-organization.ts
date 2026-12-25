import type { OrganizationApiKey } from "@/lib/api-keys";
import type { OrganizationMembership } from "@/lib/organizations";

/**
 * The Sandbox Organization every account has (PRD FR-1.1, ADR-0030). EduAI
 * does not know it: Customer Web adds it to the roster and answers everything
 * inside it with sample data, so its id must never be sent upstream.
 */
export const SANDBOX_ORGANIZATION_ID = "org_sandbox";
export const SANDBOX_DATA_LABEL = "Dữ liệu mẫu";

export const SANDBOX_ORGANIZATION: OrganizationMembership = {
  id: SANDBOX_ORGANIZATION_ID,
  name: "Sandbox",
  status: "active",
  // Admin, not owner: nothing here can be renamed or reconfigured.
  membershipRole: "admin",
  entitlements: ["writing", "speaking"],
};

/** The one ready key. It is a label for the Playground: it has no raw value. */
export const SANDBOX_API_KEY: OrganizationApiKey = {
  id: "ak_00000000000000000SANDB0XKY",
  name: "Sandbox key",
  key_prefix: "aihub_sandbox_",
  scopes: ["writing.grade", "speaking.grade", "writing.exercise"],
  allowed_environments: ["sandbox"],
  status: "active",
  expires_at: null,
  last_used_at: null,
  created_at: "2026-12-26T00:00:00.000Z",
};

export function isSandboxOrganization(organizationId: string) {
  return organizationId === SANDBOX_ORGANIZATION_ID;
}

/**
 * Puts the Sandbox Organization first in a roster payload. A payload without
 * an organizations array is returned as it came, so the Console still reports
 * it as unreadable.
 */
export function withSandboxOrganization(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const data = (payload as { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return payload;
  const organizations = (data as { organizations?: unknown }).organizations;
  if (!Array.isArray(organizations)) return payload;
  const { id, name, status, entitlements, membershipRole } =
    SANDBOX_ORGANIZATION;
  return {
    ...payload,
    data: {
      ...data,
      organizations: [
        {
          organization_id: id,
          name,
          status,
          entitlements,
          membership: { role: membershipRole },
        },
        ...organizations,
      ],
    },
  };
}

/**
 * The refusal for every change to the Sandbox Organization, or null for any
 * other Organization. Call it before anything is sent to EduAI.
 */
export function refuseSandboxChange(organizationId: string): Response | null {
  if (!isSandboxOrganization(organizationId)) return null;
  return Response.json(
    { error: { code: "SANDBOX_READ_ONLY" } },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
}
