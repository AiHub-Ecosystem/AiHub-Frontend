/** One run of feedback text. */
export interface FeedbackRun {
  readonly text: string;
  readonly tag?: "strong" | "em";
}

export interface FeedbackBlock {
  readonly tag: "p" | "ul" | "ol";
  /** One entry for a paragraph, one per item for a list. */
  readonly lines: readonly (readonly FeedbackRun[])[];
  /** The number a list starts at, when another block interrupted it. */
  readonly start?: number;
}

const EMPHASIS = /\*\*(?=\S)(.+?)\*\*|\*(?=\S)([^*]+?)\*/g;
const LIST_ITEM = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/;

function runs(line: string): FeedbackRun[] {
  const result: FeedbackRun[] = [];
  let from = 0;
  for (const match of line.matchAll(EMPHASIS)) {
    if (match.index > from) {
      result.push({ text: line.slice(from, match.index) });
    }
    result.push(
      match[1] !== undefined
        ? { text: match[1], tag: "strong" }
        : { text: match[2]!, tag: "em" }
    );
    from = match.index + match[0].length;
  }
  if (from < line.length) {
    result.push({ text: line.slice(from) });
  }
  return result;
}

/**
 * The grader writes a little Markdown: bold, italic and flat lists. Only those
 * are recognised and everything else stays literal text, so provider output
 * never becomes markup of its own.
 */
export function parseFeedback(text: string): FeedbackBlock[] {
  const blocks: (FeedbackBlock & { lines: FeedbackRun[][] })[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") {
      continue;
    }
    const item = LIST_ITEM.exec(line);
    const tag = item ? (item[1] ? "ul" : "ol") : "p";
    const content = runs(item ? item[3]! : line.trim());
    const last = blocks.at(-1);
    if (tag !== "p" && last?.tag === tag) {
      last.lines.push(content);
    } else {
      const start = Number(item?.[2] ?? 1);
      blocks.push({ tag, lines: [content], ...(start > 1 ? { start } : {}) });
    }
  }
  return blocks;
}
