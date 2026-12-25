"use client";

import { useEffect, useState } from "react";

/** Copies `text` and says so for two seconds. */
export function CopyButton({
  text,
  label = "Copy",
  disabled = false,
  icon = false,
}: {
  text: string;
  label?: string;
  disabled?: boolean;
  /** Shows an icon; `label` is then its accessible name. */
  icon?: boolean;
}) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2_000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <button
      className={icon ? "cx-code-icon" : "cx-btn cx-btn--sm"}
      disabled={disabled}
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setState("done"),
          () => setState("failed")
        )
      }
      title={icon ? label : undefined}
      type="button"
    >
      {icon && (
        <svg
          aria-hidden="true"
          fill="none"
          height="16"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
          viewBox="0 0 16 16"
          width="16"
        >
          {state === "done" ? (
            <path d="m3 8.5 3.2 3.2L13 5" />
          ) : state === "failed" ? (
            <path d="m4 4 8 8m0-8-8 8" />
          ) : (
            <>
              <rect height="8.5" rx="1.8" width="8.5" x="5.5" y="5.5" />
              <path d="M10.5 3.2A1.6 1.6 0 0 0 9 2H3.8A1.8 1.8 0 0 0 2 3.8V9c0 .7.5 1.3 1.2 1.5" />
            </>
          )}
        </svg>
      )}
      <span aria-live="polite" className={icon ? "cx-sr-only" : undefined}>
        {state === "done"
          ? "Đã copy"
          : state === "failed"
            ? "Không copy được"
            : label}
      </span>
    </button>
  );
}
