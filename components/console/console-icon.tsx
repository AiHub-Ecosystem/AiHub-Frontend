import type { ConsoleIcon as IconName } from "@/components/console/console-nav";

const PATHS: Record<IconName, string> = {
  home: "M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  key: "M8 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm3 1 9-9m-3 3 3 3m-6 0 2 2",
  code: "m8 6-5 6 5 6m8-12 5 6-5 6M14 4l-4 16",
  pen: "M4 20h4l10-10-4-4L4 16zm8-12 4 4",
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
  book: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19a2 2 0 0 1 2-2h13M9 7h6",
  headphones:
    "M4 15v-3a8 8 0 0 1 16 0v3M4 15a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2zm16 0a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2z",
  plus: "M12 3v18M3 12h18",
  route: "M4 18c4-8 12-8 16 0M12 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  chart: "M4 19V5m0 14h16M8 15v-4m4 4V8m4 7v-6",
  list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  gauge: "M6 20V10m6 10V4m6 16v-7",
  card: "M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM3 10h18",
  users:
    "M9 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4a3.5 3.5 0 0 1 0 7m5.5 9a6.5 6.5 0 0 0-5-6.3",
  gear: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3m0 14v3M4.9 4.9 7 7m10 10 2.1 2.1M2 12h3m14 0h3M4.9 19.1 7 17m10-10 2.1-2.1",
};

/** The rail's line icons, drawn at 18px in the current text colour. */
export function ConsoleIcon({ name }: { name: IconName }) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="18"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
