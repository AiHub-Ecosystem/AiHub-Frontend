import {
  CATALOG_GROUPS,
  catalogPath,
  catalogSection,
  type CatalogGroupSlug,
  type CatalogSkillSlug,
  type CatalogStatus,
} from "@/data/console-catalog";
import {
  canManageApiKeys,
  canManageBilling,
  type OrganizationMembership,
} from "@/lib/organizations";
import { isSandboxOrganization } from "@/lib/sandbox-organization";

/** Every page inside one Organization that the left rail can mark current. */
export type ConsoleSection =
  | "overview"
  | "api-keys"
  | "playground"
  | CatalogSection
  | "usage"
  | "logs"
  | "quality"
  | "billing"
  | "members"
  | "settings"
  | "webhooks";

/** A product group in the rail, or one skill page inside it. */
export type CatalogSection =
  `ielts:${CatalogGroupSlug}` | `ielts:${CatalogGroupSlug}:${CatalogSkillSlug}`;

export type ConsoleIcon =
  | "home"
  | "key"
  | "code"
  | "pen"
  | "mic"
  | "book"
  | "headphones"
  | "plus"
  | "route"
  | "chart"
  | "list"
  | "gauge"
  | "card"
  | "users"
  | "gear";

export type ConsoleNavItem = {
  section: ConsoleSection;
  label: string;
  href: string;
  icon: ConsoleIcon;
  tag?: { label: string; tone: "beta" | "soon" };
  /** Skill pages nested under a product group; the group toggles them. */
  children?: ConsoleNavItem[];
};

export type ConsoleNavGroup = { label: string | null; items: ConsoleNavItem[] };

export function organizationBase(organizationId: string) {
  return `/console/orgs/${encodeURIComponent(organizationId)}`;
}

const GROUP_ICONS: Record<CatalogGroupSlug, ConsoleIcon> = {
  "kho-de": "book",
  "cham-chua": "pen",
  "bai-tap": "plus",
};

export const SKILL_ICONS: Record<CatalogSkillSlug, ConsoleIcon> = {
  writing: "pen",
  speaking: "mic",
  reading: "book",
  listening: "headphones",
};

function productTag(status: CatalogStatus): ConsoleNavItem["tag"] {
  if (status === "beta") return { label: "Beta", tone: "beta" };
  if (status === "soon") return { label: "Soon", tone: "soon" };
  return undefined;
}

/**
 * The rail for one Organization. A page the caller's role cannot open is left
 * out rather than shown and refused: the BFF refuses it either way.
 */
export function consoleNav(
  organization: OrganizationMembership
): ConsoleNavGroup[] {
  const base = organizationBase(organization.id);
  const keys = canManageApiKeys(organization);
  const groups: ConsoleNavGroup[] = [
    {
      label: null,
      items: [
        { section: "overview", label: "Tổng quan", href: base, icon: "home" },
        ...(keys
          ? [
              {
                section: "api-keys" as const,
                label: "API Keys",
                href: `${base}/api-keys`,
                icon: "key" as const,
              },
              {
                section: "playground" as const,
                label: "Playground",
                href: `${base}/playground`,
                icon: "code" as const,
              },
            ]
          : []),
      ],
    },
    {
      label: "Sản phẩm",
      items: CATALOG_GROUPS.map((group) => ({
        section: `ielts:${group.slug}` as const,
        label: group.title,
        href: catalogPath(base, group.slug, group.pages[0].skill),
        icon: GROUP_ICONS[group.slug],
        children: group.pages.map((page) => ({
          section: catalogSection(page.group, page.skill),
          label: page.title,
          href: catalogPath(base, page.group, page.skill),
          icon: SKILL_ICONS[page.skill],
          tag: productTag(page.status),
        })),
      })),
    },
    {
      label: "Quan sát",
      items: [
        {
          section: "usage",
          label: "Usage",
          href: `${base}/usage`,
          icon: "chart",
        },
        {
          section: "logs",
          label: "Logs",
          href: `${base}/logs`,
          icon: "list",
        },
      ],
    },
    {
      label: "Tổ chức",
      items: [
        ...(canManageBilling(organization)
          ? [
              {
                section: "billing" as const,
                label: "Billing & Credit",
                href: `${base}/billing`,
                icon: "card" as const,
              },
            ]
          : []),
        {
          section: "members",
          label: "Thành viên",
          href: `${base}/members`,
          icon: "users",
        },
        {
          section: "settings",
          label: "Cài đặt",
          href: `${base}/settings`,
          icon: "gear",
        },
      ],
    },
  ];
  // The Sandbox Organization has no bill, members or settings to manage.
  return isSandboxOrganization(organization.id)
    ? groups.filter((group) => group.label !== "Tổ chức")
    : groups;
}

/** Every item the rail can mark current: the groups and their skill pages. */
export function navLeaves(groups: ConsoleNavGroup[]): ConsoleNavItem[] {
  return groups.flatMap((group) =>
    group.items.flatMap((item) => [item, ...(item.children ?? [])])
  );
}

/** Webhooks live under Settings, so the rail marks Settings for them. */
export function railSection(section: ConsoleSection): ConsoleSection {
  return section === "webhooks" ? "settings" : section;
}

export type ConsoleSearchEntry = {
  label: string;
  href: string;
  kind: "Trang" | "Endpoint";
};

/** What ⌘K finds: every page the rail shows, then every product endpoint. */
export function consoleSearchIndex(
  organization: OrganizationMembership
): ConsoleSearchEntry[] {
  const base = organizationBase(organization.id);
  const pages = consoleNav(organization).flatMap((group) =>
    group.items.flatMap((item) =>
      (item.children ?? [item]).map((page) => ({
        label: item.children ? `${item.label} · ${page.label}` : page.label,
        href: page.href,
        kind: "Trang" as const,
      }))
    )
  );
  const settings: ConsoleSearchEntry[] = isSandboxOrganization(organization.id)
    ? []
    : [
        {
          label: "Audit log",
          href: `${base}/settings?tab=audit`,
          kind: "Trang",
        },
      ];
  const endpoints = CATALOG_GROUPS.flatMap((group) =>
    group.pages.flatMap((page) =>
      page.endpoints.map((endpoint) => ({
        label: `${endpoint.method} ${endpoint.path}`,
        href: `${catalogPath(base, page.group, page.skill)}?endpoint=${endpoint.id}`,
        kind: "Endpoint" as const,
      }))
    )
  );
  return [...pages, ...settings, ...endpoints];
}

export function searchConsole(
  index: ConsoleSearchEntry[],
  query: string,
  limit = 8
): ConsoleSearchEntry[] {
  const needle = query.trim().toLocaleLowerCase("vi");
  return index
    .filter(
      (entry) => !needle || entry.label.toLocaleLowerCase("vi").includes(needle)
    )
    .slice(0, limit);
}

/** Two letters for an avatar: initials of the first two words, else the start. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return "?";
  const letters =
    words.length > 1
      ? [...words[0]][0] + [...words[1]][0]
      : [...words[0]].slice(0, 2).join("");
  return letters.toLocaleUpperCase("vi");
}
