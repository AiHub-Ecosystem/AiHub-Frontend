import "./eduai-logo.css";

const INK = "#14152b";
const ORANGE = "#F79009";

/** Graduation cap: ink board, orange tassel. Decorative. */
export function EduaiCap({
  size = 28,
  board = INK,
}: {
  size?: number | string;
  board?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className="eduai-cap"
      width={size}
      viewBox="0 0 64 44"
      fill="none"
    >
      <path
        d="M14 20v11c0 4 8 7 18 7s18-3 18-7V20l-18 7z"
        fill={board}
        opacity="0.85"
      />
      <path d="M0 14 32 2l32 12-32 12z" fill={board} />
      <path
        d="M32 14 52 20v12"
        stroke={ORANGE}
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle cx="52" cy="34" r="3.2" fill={ORANGE} />
      <circle cx="32" cy="14" r="2.6" fill={ORANGE} />
    </svg>
  );
}

/**
 * EduAI wordmark: "Edu" ink + "AI" orange, both 800, with a cap worn on
 * the E. `tone="dark"` turns "Edu" and the cap white for dark grounds.
 * Size follows the parent font-size.
 */
export function EduaiLogo({
  tone = "light",
  className,
}: {
  tone?: "light" | "dark";
  className?: string;
}) {
  return (
    <span
      className={`eduai-logo${tone === "dark" ? " eduai-logo--dark" : ""}${
        className ? ` ${className}` : ""
      }`}
    >
      <EduaiCap size="0.9em" board={tone === "dark" ? "#ffffff" : INK} />
      <span className="eduai-logo-edu">Edu</span>
      <span className="eduai-logo-ai">AI</span>
    </span>
  );
}
