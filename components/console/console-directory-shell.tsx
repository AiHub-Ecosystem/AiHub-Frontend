"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { EduaiLogo } from "@/components/brand/eduai-logo";
import {
  THEME_KEY,
  closeOnEscape,
  store,
  useAccountName,
  usePref,
} from "@/components/console/console-shell";
import { initials } from "@/components/console/console-nav";
import { SessionActivity } from "@/components/session-activity";
import { broadcastLogout } from "@/lib/logout-signal";

/**
 * The Console frame for pages that sit above any one Organization (the
 * Organization list): same top bar as ConsoleShell, without the Organization
 * switcher, search and left rail, which all need an Organization to point at.
 */
export function ConsoleDirectoryShell({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const storedTheme = usePref(THEME_KEY);
  const theme =
    storedTheme === "light" || storedTheme === "dark" ? storedTheme : null;
  const username = useAccountName();

  return (
    <div className="cx" data-cx="" data-theme={theme ?? undefined}>
      <SessionActivity />
      <header className="cx-top">
        <Link className="cx-brand" href="/console/orgs">
          <EduaiLogo />
          <span aria-hidden="true" className="cx-sep">
            /
          </span>
          <span className="cx-word cx-muted">Console</span>
        </Link>
        <div className="cx-icons cx-icons--end">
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
            onClick={() => store(THEME_KEY, theme === "dark" ? "light" : "dark")}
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
          <details className="cx-account" onKeyDown={closeOnEscape}>
            <summary aria-label="Tài khoản" className="cx-ibtn">
              <span aria-hidden="true" className="cx-avatar">
                {username ? initials(username) : "·"}
              </span>
            </summary>
            <div className="cx-menu cx-menu--right">
              {username && (
                <p className="cx-menu-head">
                  <b>{username}</b>
                </p>
              )}
              <form
                action="/app/api/auth/logout"
                method="post"
                onSubmit={broadcastLogout}
              >
                <button className="cx-menu-item" type="submit">
                  Đăng xuất
                </button>
              </form>
            </div>
          </details>
        </div>
      </header>

      <div className="cx-body">
        <main className="cx-main">
          <div className="cx-wrap">
            <div className="cx-phead">
              <div>
                <h1>{title}</h1>
                {description && <p>{description}</p>}
              </div>
              {actions && <div className="cx-actions">{actions}</div>}
            </div>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
