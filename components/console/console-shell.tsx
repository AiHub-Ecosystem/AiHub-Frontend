"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ConsoleIcon } from "@/components/console/console-icon";
import {
  consoleNav,
  consoleSearchIndex,
  initials,
  navLeaves,
  railSection,
  searchConsole,
  type ConsoleNavItem,
  type ConsoleSection,
} from "@/components/console/console-nav";
import { useDpopJson } from "@/components/console/use-dpop-json";
import { SessionActivity } from "@/components/session-activity";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { EduaiLogo } from "@/components/brand/eduai-logo";
import {
  membershipRoleLabel,
  organizationDestination,
  organizationStatusLabel,
  type OrganizationMembership,
} from "@/lib/organizations";
import {
  isSandboxOrganization,
  SANDBOX_DATA_LABEL,
} from "@/lib/sandbox-organization";

const RAIL_KEY = "aihub.console.rail";
export const THEME_KEY = "aihub.console.theme";

type Theme = "light" | "dark";

const PREFS_EVENT = "aihub:console-prefs";

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode: the choice is not kept.
  }
  window.dispatchEvent(new Event(PREFS_EVENT));
}

function subscribePrefs(onChange: () => void) {
  window.addEventListener(PREFS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(PREFS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** A stored Console preference; null on the server and before hydration. */
export function usePref(key: string): string | null {
  return useSyncExternalStore(
    subscribePrefs,
    () => readStored(key),
    () => null
  );
}

/** The signed-in account's username, for the greeting and the avatar. */
export function useAccountName(): string | null {
  const { data } = useDpopJson<{ data?: { username?: string } }>(
    "/app/api/account"
  );
  return data?.data?.username ?? null;
}

/** Closes an open <details> menu on Escape and returns focus to its summary. */
export function closeOnEscape(event: React.KeyboardEvent<HTMLDetailsElement>) {
  if (event.key !== "Escape" || !event.currentTarget.open) return;
  event.currentTarget.open = false;
  event.currentTarget.querySelector("summary")?.focus();
}

function OrganizationMenu({
  organization,
  roster,
}: {
  organization: OrganizationMembership;
  roster: OrganizationMembership[];
}) {
  const switchable = roster.length > 1;
  return (
    <details className="cx-orgsw" onKeyDown={closeOnEscape}>
      <summary
        aria-label={
          switchable
            ? `Chuyển Organization (đang mở ${organization.name})`
            : `Organization ${organization.name}`
        }
      >
        <span aria-hidden="true" className="cx-avatar cx-avatar--sm">
          {initials(organization.name)}
        </span>
        <span className="cx-orgsw-name">{organization.name}</span>
        <span className={`cx-env cx-env--${organization.status}`}>
          {isSandboxOrganization(organization.id)
            ? SANDBOX_DATA_LABEL
            : organizationStatusLabel(organization.status)}
        </span>
        <span aria-hidden="true" className="cx-chev">
          ▾
        </span>
      </summary>
      <nav aria-label="Organizations" className="cx-menu">
        {roster.map((item) => (
          <Link
            aria-current={item.id === organization.id ? "page" : undefined}
            className="cx-menu-item"
            href={organizationDestination(item)}
            key={item.id}
          >
            <span>{item.name}</span>
            {/* Only what differs from an active Owner is spelled out. */}
            <span className="cx-muted">
              {isSandboxOrganization(item.id)
                ? SANDBOX_DATA_LABEL
                : [
                    item.membershipRole !== "owner" &&
                      membershipRoleLabel(item.membershipRole),
                    item.status !== "active" &&
                      organizationStatusLabel(item.status),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </span>
          </Link>
        ))}
        <Link className="cx-menu-item cx-menu-foot" href="/console/orgs">
          Tất cả Organizations →
        </Link>
      </nav>
    </details>
  );
}

function SearchDialog({
  open,
  onOpenChange,
  organization,
  theme,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organization: OrganizationMembership;
  theme: Theme | null;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const index = useMemo(() => consoleSearchIndex(organization), [organization]);
  const results = searchConsole(index, query);

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) setQuery("");
        onOpenChange(next);
      }}
      open={open}
    >
      <DialogContent
        aria-describedby={undefined}
        className="cx-search"
        data-cx-dialog=""
        data-theme={theme ?? undefined}
      >
        <DialogTitle className="cx-sr">Tìm trong Console</DialogTitle>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!results[0]) return;
            onOpenChange(false);
            router.push(results[0].href);
          }}
        >
          <input
            aria-label="Tìm trang hoặc endpoint"
            autoComplete="off"
            className="cx-inp"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm trang, endpoint…"
            value={query}
          />
        </form>
        <ul className="cx-search-results">
          {results.length ? (
            results.map((entry) => (
              <li key={`${entry.kind}-${entry.label}`}>
                <Link href={entry.href} onClick={() => onOpenChange(false)}>
                  <span className="cx-role">{entry.kind}</span>
                  <span>{entry.label}</span>
                </Link>
              </li>
            ))
          ) : (
            <li className="cx-muted">Không có kết quả</li>
          )}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

function NavTag({ item }: { item: ConsoleNavItem }) {
  if (!item.tag) return null;
  return (
    <span className={`cx-tag cx-tag--${item.tag.tone}`}>{item.tag.label}</span>
  );
}

/**
 * One rail entry. A product group toggles the skill pages under it, like a
 * Cloudflare product menu; it opens by itself while one of its pages is open.
 */
function RailItem({
  item,
  current,
  expanded,
  onToggle,
  onNavigate,
}: {
  item: ConsoleNavItem;
  current: ConsoleSection;
  expanded: boolean | undefined;
  onToggle: (section: ConsoleSection, open: boolean) => void;
  onNavigate: () => void;
}) {
  const children = item.children;
  if (!children)
    return (
      <Link
        aria-current={item.section === current ? "page" : undefined}
        className="cx-nitem"
        data-label={item.label}
        href={item.href}
        onClick={onNavigate}
      >
        <ConsoleIcon name={item.icon} />
        <span className="cx-nlabel">{item.label}</span>
        <NavTag item={item} />
      </Link>
    );
  const holdsCurrent = children.some((child) => child.section === current);
  const open = expanded ?? holdsCurrent;
  const listId = `cx-sub-${item.section.replaceAll(":", "-")}`;
  return (
    <div className="cx-nparent">
      <button
        aria-controls={listId}
        aria-expanded={open}
        className={`cx-nitem cx-nitem--parent${holdsCurrent ? " is-holding" : ""}`}
        data-label={item.label}
        onClick={() => onToggle(item.section, !open)}
        type="button"
      >
        <ConsoleIcon name={item.icon} />
        <span className="cx-nlabel">{item.label}</span>
        <span aria-hidden="true" className="cx-nchev">
          ▾
        </span>
      </button>
      {open && (
        <div className="cx-nsub" id={listId}>
          {children.map((child) => (
            <Link
              aria-current={child.section === current ? "page" : undefined}
              className="cx-nitem cx-nitem--child"
              data-label={child.label}
              href={child.href}
              key={child.section}
              onClick={onNavigate}
            >
              <ConsoleIcon name={child.icon} />
              <span className="cx-nlabel">{child.label}</span>
              <NavTag item={child} />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The frame of every page inside one Organization: a top bar with the
 * Organization switcher and ⌘K search, a collapsible left rail, and the page.
 */
export function ConsoleShell({
  organization,
  roster,
  section,
  title,
  description,
  actions,
  wide = false,
  children,
}: {
  organization: OrganizationMembership;
  roster: OrganizationMembership[];
  section: ConsoleSection;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** For pages with side-by-side panels, which need more than one column. */
  wide?: boolean;
  children: ReactNode;
}) {
  const collapsed = usePref(RAIL_KEY) === "collapsed";
  const storedTheme = usePref(THEME_KEY);
  const theme: Theme | null =
    storedTheme === "light" || storedTheme === "dark" ? storedTheme : null;
  const [railOpen, setRailOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<
    Partial<Record<ConsoleSection, boolean>>
  >({});
  const username = useAccountName();
  const groups = consoleNav(organization);
  const current = railSection(section);
  const leaf = navLeaves(groups).find((item) => item.section === current);
  const parent = groups
    .flatMap((group) => group.items)
    .find((item) => item.children?.some((child) => child.section === current));
  const crumb = leaf
    ? parent
      ? `${parent.label} › ${leaf.label}`
      : leaf.label
    : undefined;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function toggleTheme() {
    store(THEME_KEY, theme === "dark" ? "light" : "dark");
  }

  function toggleRail() {
    store(RAIL_KEY, collapsed ? "expanded" : "collapsed");
  }

  return (
    <div className="cx" data-cx="" data-theme={theme ?? undefined}>
      <SessionActivity />
      <header className="cx-top">
        <button
          aria-expanded={railOpen}
          aria-label="Mở menu"
          className="cx-ibtn cx-hamb"
          onClick={() => setRailOpen((open) => !open)}
          type="button"
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="18"
            stroke="currentColor"
            strokeWidth="2"
            viewBox="0 0 24 24"
            width="18"
          >
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
        <Link className="cx-brand" href="/console/orgs">
          <EduaiLogo />
          <span aria-hidden="true" className="cx-sep">
            /
          </span>
          <span className="cx-word cx-muted">Console</span>
        </Link>
        <OrganizationMenu organization={organization} roster={roster} />
        <button
          className="cx-searchbtn"
          onClick={() => setSearchOpen(true)}
          type="button"
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="16"
            stroke="currentColor"
            strokeWidth="2"
            viewBox="0 0 24 24"
            width="16"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span>Tìm trang, endpoint…</span>
          <kbd>⌘K</kbd>
        </button>
        <div className="cx-icons">
          <Link
            aria-label="Tài liệu"
            className="cx-ibtn cx-docs"
            href="/docs"
            title="Tài liệu"
          >
            <svg
              aria-hidden="true"
              fill="none"
              height="18"
              stroke="currentColor"
              strokeWidth="2"
              viewBox="0 0 24 24"
              width="18"
            >
              <path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
              <path d="M8 7h8M8 11h8M8 15h5" />
            </svg>
          </Link>
          <button
            aria-label="Đổi giao diện sáng/tối"
            className="cx-ibtn"
            onClick={toggleTheme}
            title="Đổi giao diện sáng/tối"
            type="button"
          >
            <svg
              aria-hidden="true"
              fill="none"
              height="18"
              stroke="currentColor"
              strokeWidth="2"
              viewBox="0 0 24 24"
              width="18"
            >
              <path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" />
            </svg>
          </button>
          <details
            className="cx-account account-menu"
            onKeyDown={closeOnEscape}
          >
            <summary aria-label="Tài khoản" className="cx-ibtn">
              <span aria-hidden="true" className="cx-avatar">
                {username ? initials(username) : "·"}
              </span>
              <span className="cx-sr-only">Tài khoản</span>
            </summary>
            <div className="cx-menu cx-menu--right">
              {username && (
                <p className="cx-menu-head">
                  <span className="cx-muted">
                    {isSandboxOrganization(organization.id)
                      ? SANDBOX_DATA_LABEL
                      : membershipRoleLabel(organization.membershipRole)}{" "}
                    · {organization.name}
                  </span>
                </p>
              )}
              <div data-account-avatar-root="" />
            </div>
          </details>
        </div>
      </header>

      <div className="cx-body">
        <aside
          className={`cx-rail${collapsed ? " is-collapsed" : ""}${railOpen ? " is-open" : ""}`}
        >
          <nav aria-label="Console">
            {groups.map((group) => (
              <div className="cx-group" key={group.label ?? "main"}>
                {group.label && <p className="cx-grp">{group.label}</p>}
                {group.items.map((item) => (
                  <RailItem
                    current={current}
                    expanded={expandedGroups[item.section]}
                    item={item}
                    key={item.section}
                    onNavigate={() => setRailOpen(false)}
                    onToggle={(section, open) =>
                      setExpandedGroups((groups) => ({
                        ...groups,
                        [section]: open,
                      }))
                    }
                  />
                ))}
              </div>
            ))}
          </nav>
          <div className="cx-railfoot">
            <button
              aria-expanded={!collapsed}
              className="cx-collapse"
              onClick={toggleRail}
              type="button"
            >
              <svg
                aria-hidden="true"
                fill="none"
                height="18"
                stroke="currentColor"
                strokeWidth="2"
                viewBox="0 0 24 24"
                width="18"
              >
                <path d={collapsed ? "m9 6 6 6-6 6" : "m15 6-6 6 6 6"} />
              </svg>
              <span className="cx-nlabel">Thu gọn</span>
            </button>
          </div>
        </aside>

        <main className="cx-main">
          <div className={wide ? "cx-wrap cx-wrap--wide" : "cx-wrap"}>
            <nav aria-label="Breadcrumb" className="cx-crumbs">
              <span>{organization.name}</span>
              <span aria-hidden="true">›</span>
              <b>{crumb ?? title}</b>
            </nav>
            <div className="cx-phead">
              <div>
                <h1>{title}</h1>
                {description && <p>{description}</p>}
              </div>
              {actions && <div className="cx-actions">{actions}</div>}
            </div>
            {isSandboxOrganization(organization.id) && (
              <p className="cx-notice" role="note">
                Bạn đang ở Sandbox: mọi kết quả là dữ liệu mẫu, miễn phí và
                không giới hạn lượt.
              </p>
            )}
            {organization.status === "suspended" && (
              <p className="cx-notice" role="status">
                Organization đang tạm ngưng. Trang này chỉ hiển thị thông tin
                đọc.
              </p>
            )}
            {children}
          </div>
        </main>
      </div>

      <SearchDialog
        onOpenChange={setSearchOpen}
        open={searchOpen}
        organization={organization}
        theme={theme}
      />
    </div>
  );
}
