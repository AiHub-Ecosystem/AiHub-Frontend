import { describe, expect, it } from "vitest";
import {
  organizationDestination,
  organizationLanding,
  validatedOrganizationName,
  type OrganizationMembership,
} from "@/lib/organizations";
import { SANDBOX_ORGANIZATION } from "@/lib/sandbox-organization";

const membership = (
  role: OrganizationMembership["membershipRole"],
  status: OrganizationMembership["status"] = "active",
  id = "org-123456789"
): OrganizationMembership => ({
  id,
  name: "EduAI",
  status,
  membershipRole: role,
  entitlements: ["writing"],
});

describe("organization routing", () => {
  it.each([
    ["owner", "active", "/console/orgs/org-123456789"],
    ["admin", "active", "/console/orgs/org-123456789"],
    ["member", "active", "/console/orgs/org-123456789"],
    ["owner", "suspended", "/console/orgs/org-123456789"],
  ] as const)(
    "routes %s / %s to its allowed destination",
    (role, status, expected) => {
      expect(organizationDestination(membership(role, status))).toBe(expected);
    }
  );

  it("chooses the detail page or organization directory by roster size", () => {
    expect(organizationLanding([])).toBe("/console/orgs");
    expect(organizationLanding([membership("owner")])).toBe(
      "/console/orgs/org-123456789"
    );
    expect(
      organizationLanding([
        membership("owner"),
        membership("member", "active", "org-another"),
      ])
    ).toBe("/console/orgs");
  });
});

describe("organization landing with the Sandbox", () => {
  it("does not count the Sandbox as one of the caller's own", () => {
    expect(organizationLanding([SANDBOX_ORGANIZATION])).toBe("/console/orgs");
    expect(
      organizationLanding([SANDBOX_ORGANIZATION, membership("owner")])
    ).toBe("/console/orgs/org-123456789");
  });
});

describe("Organization name validation", () => {
  it("trims and counts Unicode characters like the backend", () => {
    expect(validatedOrganizationName("  EduAI  ")).toBe("EduAI");
    expect(validatedOrganizationName("😀".repeat(100))).toBe("😀".repeat(100));
    expect(validatedOrganizationName("😀".repeat(101))).toBeNull();
    expect(validatedOrganizationName("   ")).toBeNull();
  });
});
