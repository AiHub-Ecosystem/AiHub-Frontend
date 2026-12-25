"use client";

import { useState } from "react";

/** A chart named by an answer or typed by the reader; it may not load. */
export function ChartImage({ url }: { url: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!url) return null;
  if (failed === url)
    return <p className="cx-lms-help">Không tải được ảnh của đề này.</p>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- The chart can be on any host the customer uses, so it is loaded directly.
    <img
      alt="Biểu đồ của đề bài"
      className="cx-lms-img"
      onError={() => setFailed(url)}
      src={url}
    />
  );
}

/** One of several items to open: prompts, parts, topics. */
export function Tabs({
  label,
  items,
  active,
  onSelect,
}: {
  label: string;
  items: string[];
  active: number;
  onSelect: (index: number) => void;
}) {
  if (items.length < 2) return null;
  return (
    <div aria-label={label} className="cx-lms-tabs" role="group">
      {items.map((item, index) => (
        <button
          aria-pressed={index === active}
          key={index}
          onClick={() => onSelect(index)}
          type="button"
        >
          {item}
        </button>
      ))}
    </div>
  );
}
