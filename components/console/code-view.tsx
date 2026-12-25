import type { CSSProperties, ReactNode } from "react";
import type { CodeLanguage } from "@/lib/playground-code";

export type CodeViewLanguage = CodeLanguage | "json";

const JSON_TOKEN =
  /("(?:\\.|[^"\\])*")(?=\s*:)|("(?:\\.|[^"\\])*")|(\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b)/gu;
const CODE_TOKEN =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\B--?[a-z][\w-]*|\b(?:const|await|new|if|throw|import|not|raise|curl)\b)|(\b(?:true|false|null|True|False|None)\b|\b\d+(?:\.\d+)?\b)/gu;
const SYNTAX = {
  json: { token: JSON_TOKEN, names: ["key", "str"] },
  code: { token: CODE_TOKEN, names: ["str", "key"] },
};
/** Past this, one element per token makes the page slow; plain text will do. */
const MAX_COLOURED_CHARS = 40_000;

function coloured(
  line: string,
  { token, names }: (typeof SYNTAX)["json"]
): ReactNode[] {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of line.matchAll(token)) {
    const [, first, second] = match;
    parts.push(
      line.slice(last, match.index),
      <span
        className={`cx-tok-${first ? names[0] : second ? names[1] : "lit"}`}
        key={match.index}
      >
        {match[0]}
      </span>
    );
    last = match.index + match[0].length;
  }
  parts.push(line.slice(last));
  return parts;
}

/**
 * Code or JSON with line numbers and colours. The numbers are CSS counters, so
 * selecting text never copies them. A wrapped line continues under its own
 * indentation.
 */
export function CodeView({
  text,
  language,
  label,
}: {
  text: string;
  language: CodeViewLanguage;
  label: string;
}) {
  if (text.length > MAX_COLOURED_CHARS)
    return (
      <pre
        aria-label={label}
        className="cx-code-pre"
        role="region"
        tabIndex={0}
      >
        <span className="cx-code-plain">{text}</span>
      </pre>
    );
  const syntax = SYNTAX[language === "json" ? "json" : "code"];
  return (
    <pre aria-label={label} className="cx-code-pre" role="region" tabIndex={0}>
      {text.split("\n").map((line, index) => (
        <span
          className="cx-code-line"
          key={index}
          style={
            {
              "--indent": line.length - line.trimStart().length,
            } as CSSProperties
          }
        >
          {line ? coloured(line, syntax) : " "}
        </span>
      ))}
    </pre>
  );
}
