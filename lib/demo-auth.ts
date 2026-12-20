import type { OrganizationMembership } from "@/lib/organizations";

export const DEMO_ACCOUNT_EMAIL = "demo@aihub.vn";
export const DEMO_ACCOUNT_PASSWORD = "AiHubDemo2026!";
// Must match isWebSessionId (/^[A-Za-z0-9_-]{43}$/).
export const DEMO_SESSION_TOKEN = "demo_session_aihub_local_dev_token_00000001";

function isDemoAuthEnabled() {
  return process.env.NODE_ENV !== "production";
}

export function isDemoCredentials(email: string, password: string) {
  if (!isDemoAuthEnabled()) return false;
  return (
    email.trim().toLowerCase() === DEMO_ACCOUNT_EMAIL &&
    password.trim() === DEMO_ACCOUNT_PASSWORD
  );
}

export function isDemoSessionToken(token: string | null | undefined) {
  if (!isDemoAuthEnabled()) return false;
  return token === DEMO_SESSION_TOKEN;
}

export const DEMO_ORGANIZATION_ROSTER: OrganizationMembership[] = [
  {
    id: "org_demo_wispace",
    name: "Wispace EdTech",
    status: "active",
    membershipRole: "owner",
    entitlements: [
      "writing",
      "speaking",
      "exam_gen",
      "grade",
      "exercise",
      "exam_room",
      "weakness",
    ],
    identityConfigured: false,
  },
];

export const DEMO_ORGANIZATION_ROSTER_PAYLOAD = {
  data: {
    organizations: DEMO_ORGANIZATION_ROSTER.map((org) => ({
      organization_id: org.id,
      name: org.name,
      status: org.status,
      entitlements: org.entitlements,
      identity_configured: org.identityConfigured,
      membership: { role: org.membershipRole },
    })),
  },
};
