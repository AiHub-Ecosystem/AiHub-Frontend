"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * The Console renders its own full-screen shell (including its own account
 * menu and avatar portal root). Skipping the shared site header/footer on
 * `/console` avoids duplicate hidden landmarks and duplicate `.account-menu`
 * elements in the DOM.
 */
export function SiteChromeGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/console" || pathname.startsWith("/console/")) return null;
  return <>{children}</>;
}
