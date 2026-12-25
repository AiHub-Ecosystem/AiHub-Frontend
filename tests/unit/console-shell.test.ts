import { describe, expect, it } from "vitest";
import {
  consoleNav,
  consoleSearchIndex,
  initials,
  navLeaves,
  railSection,
  searchConsole,
} from "@/components/console/console-nav";
import {
  overviewStats,
  quickstartSteps,
} from "@/components/console/overview-model";
import { productUsage } from "@/components/console/product-body";
import { consoleProduct } from "@/data/console-products";
import type { OrganizationUsage } from "@/data/console-preview";
import type { OrganizationMembership } from "@/lib/organizations";

const org = (
  role: OrganizationMembership["membershipRole"],
  status: OrganizationMembership["status"] = "active",
  extra: Partial<OrganizationMembership> = {}
): OrganizationMembership => ({
  id: "org 1",
  name: "Wispace EdTech",
  status,
  membershipRole: role,
  entitlements: ["writing"],
  ...extra,
});

const usageFixture: OrganizationUsage = {
  period: { start: "2026-12-05", end: "2026-12-12" },
  plan: { name: "Starter", monthly_call_limit: 2_000 },
  used: 90,
  daily: [10, 10, 10, 10, 10, 10, 10, 20].map((calls, index) => ({
    date: `2026-12-${String(5 + index).padStart(2, "0")}`,
    calls,
  })),
  by_endpoint: [
    {
      method: "POST",
      path: "/v1/ielts/writing/task2/grade",
      calls: 60,
      errors: 3,
      p90_latency_ms: 41_800,
    },
    {
      method: "POST",
      path: "/v1/ielts/speaking/grading",
      calls: 30,
      errors: 0,
      p90_latency_ms: 18_900,
    },
  ],
};

const sections = (organization: OrganizationMembership) =>
  navLeaves(consoleNav(organization)).map((item) => item.section);

describe("console rail", () => {
  it("shows every page to an active owner, with encoded links", () => {
    const nav = consoleNav(org("owner"));
    expect(nav.map((group) => group.label)).toEqual([
      null,
      "Sản phẩm",
      "Quan sát",
      "Tổ chức",
    ]);
    expect(sections(org("owner"))).toEqual([
      "overview",
      "api-keys",
      "playground",
      "ielts:kho-de",
      "ielts:kho-de:writing",
      "ielts:kho-de:speaking",
      "ielts:kho-de:reading",
      "ielts:kho-de:listening",
      "ielts:cham-chua",
      "ielts:cham-chua:writing",
      "ielts:cham-chua:speaking",
      "ielts:bai-tap",
      "ielts:bai-tap:writing",
      "ielts:bai-tap:speaking",
      "usage",
      "logs",
      "billing",
      "members",
      "settings",
    ]);
    expect(nav[0].items[1].href).toBe("/console/orgs/org%201/api-keys");
  });

  it("hides key and billing pages from a member", () => {
    const visible = sections(org("member"));
    expect(visible).not.toContain("api-keys");
    expect(visible).not.toContain("playground");
    expect(visible).not.toContain("billing");
    expect(visible).toContain("members");
  });

  it("keeps billing but drops keys for an admin of a suspended Organization", () => {
    const visible = sections(org("admin", "suspended"));
    expect(visible).toContain("billing");
    expect(visible).not.toContain("api-keys");
  });

  it("nests the skills under three product groups, like Cloudflare", () => {
    const groups = consoleNav(org("owner"))[1].items;
    expect(groups.map((item) => item.label)).toEqual([
      "Kho đề IELTS",
      "Chấm chữa IELTS",
      "Bài tập IELTS",
    ]);
    expect(
      groups.map((item) => item.children?.map((child) => child.label))
    ).toEqual([
      ["IELTS Writing", "IELTS Speaking", "IELTS Reading", "IELTS Listening"],
      ["IELTS Writing", "IELTS Speaking"],
      ["IELTS Writing", "IELTS Speaking"],
    ]);
    expect(groups[1].children?.[0].href).toBe(
      "/console/orgs/org%201/ielts/cham-chua/writing"
    );
    expect(groups[0].href).toBe(groups[0].children?.[0].href);
  });

  it("tags beta and upcoming skill pages", () => {
    const skills = (label: string) =>
      consoleNav(org("owner"))[1].items.find((item) => item.label === label)!
        .children!;
    expect(skills("Bài tập IELTS")[0].tag).toEqual({
      label: "Beta",
      tone: "beta",
    });
    expect(skills("Bài tập IELTS")[1].tag?.tone).toBe("soon");
    expect(skills("Kho đề IELTS")[0].tag).toBe(undefined);
  });

  it("marks Settings for the webhooks page", () => {
    expect(railSection("webhooks")).toBe("settings");
    expect(railSection("usage")).toBe("usage");
  });
});

describe("console search", () => {
  it("finds pages and endpoints, case-insensitively", () => {
    const index = consoleSearchIndex(org("owner"));
    expect(searchConsole(index, "AUDIT")[0]).toMatchObject({
      label: "Audit log",
      kind: "Trang",
    });
    const speaking = searchConsole(index, "speaking/questions/grade");
    expect(speaking.every((entry) => entry.kind === "Endpoint")).toBe(true);
    expect(speaking[0].href).toBe(
      "/console/orgs/org%201/ielts/cham-chua/speaking?endpoint=cham-chua.speaking.question-grade"
    );
  });

  it("finds a skill page by its group and name", () => {
    const index = consoleSearchIndex(org("owner"));
    expect(
      searchConsole(index, "kho đề ielts · ielts reading")[0]
    ).toMatchObject({
      kind: "Trang",
      href: "/console/orgs/org%201/ielts/kho-de/reading",
    });
  });

  it("does not offer pages the role cannot open", () => {
    const labels = consoleSearchIndex(org("member")).map(
      (entry) => entry.label
    );
    expect(labels).not.toContain("API Keys");
  });

  it("hides pages that only had illustrative data", () => {
    const labels = consoleSearchIndex(org("owner")).map((entry) => entry.label);
    expect(labels).not.toContain("Webhooks");
    expect(labels).not.toContain("Chất lượng chấm");
  });

  it("caps the results", () => {
    expect(searchConsole(consoleSearchIndex(org("owner")), "", 3)).toHaveLength(
      3
    );
  });
});

describe("initials", () => {
  it("takes two words, or the start of one", () => {
    expect(initials("Wispace EdTech")).toBe("WE");
    expect(initials("trieu")).toBe("TR");
    expect(initials("  ")).toBe("?");
    expect(initials("đức anh")).toBe("ĐA");
  });
});

describe("overview stats", () => {
  it("summarises usage", () => {
    expect(overviewStats(usageFixture)).toEqual({
      today: 20,
      changePercent: 100,
      p90LatencyMs: 41_800,
      errors: 3,
      errorRatePercent: 3.33,
    });
  });

  it("has no change without seven earlier days", () => {
    const stats = overviewStats({
      period: { start: "2026-12-11", end: "2026-12-12" },
      plan: { name: "Sandbox", monthly_call_limit: 25 },
      used: 3,
      daily: [
        { date: "2026-12-11", calls: 1 },
        { date: "2026-12-12", calls: 2 },
      ],
      by_endpoint: [],
    });
    expect(stats).toEqual({
      today: 2,
      changePercent: null,
      p90LatencyMs: 0,
      errors: 0,
      errorRatePercent: 0,
    });
  });
});

describe("quickstart steps", () => {
  it("ticks only what the Console can read", () => {
    const steps = quickstartSteps(
      org("owner", "active", { identityConfigured: true }),
      2
    );
    expect(steps.map((step) => step.done)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it("promises no Sandbox allowance figure", () => {
    const hints = quickstartSteps(org("owner"), 0).map((step) => step.hint);
    expect(hints.join(" ")).not.toMatch(/\d+ lượt/);
  });

  it("offers a member no action it cannot take", () => {
    const steps = quickstartSteps(org("member"), null);
    expect(steps[1]).toMatchObject({ done: false, action: undefined });
    expect(steps[2].action).toBeUndefined();
    expect(steps[4].action).toBeUndefined();
  });
});

describe("console products", () => {
  it("splits usage rows by product", () => {
    const usage = usageFixture;
    const writing = productUsage(consoleProduct("writing")!, usage);
    const speaking = productUsage(consoleProduct("speaking")!, usage);
    const total = usage.by_endpoint.reduce((sum, row) => sum + row.calls, 0);
    expect(writing.calls + speaking.calls).toBe(total);
    expect(productUsage(consoleProduct("roadmap")!, usage)).toEqual({
      calls: 0,
      errors: 0,
      p90LatencyMs: null,
    });
  });

  it("counts /v2 grades, and leaves the content library out of them", () => {
    const row = (path: string) => ({
      method: "POST" as const,
      path,
      calls: 1,
      errors: 0,
      p90_latency_ms: 1,
    });
    const usage = {
      ...usageFixture,
      by_endpoint: [
        "/v2/ielts/writing/task1/grade",
        "/v2/ielts/writing/task1/templates",
        "/v2/ielts/writing/micro-exercises",
        "/v2/ielts/speaking/questions/grade",
        "/v2/ielts/speaking/questions",
      ].map(row),
    };
    for (const slug of ["writing", "speaking", "exercise"])
      expect(productUsage(consoleProduct(slug)!, usage).calls, slug).toBe(1);
  });

  it("knows no unknown slug", () => {
    expect(consoleProduct("benchmark")).toBeUndefined();
  });
});
