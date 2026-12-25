import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const RULE_FILES = ["AGENTS.md", "CLAUDE.md", ".cursorrules"];

// Paths under this heading belong to the aihub-be repository.
const BACKEND_SECTION = /^## Backend$[\s\S]*?(?=^## |(?![\s\S]))/m;
const LOCAL_CHECKOUT = /(?:\b[A-Z]:\\|\/Users\/|\/home\/)[^\s`]*/g;

function referencedPaths(text: string) {
  const quoted = [...text.matchAll(/`([^`\s]+)`/g)]
    .map((match) => match[1])
    .filter((token) => /^[\w.@-]+(?:\/[\w.@-]*)*$/.test(token))
    .filter((token) => token.includes("/") || /\.\w+$/.test(token));
  const imported = [...text.matchAll(/^@(\S+)$/gm)].map((match) => match[1]);
  return [...quoted, ...imported];
}

describe("agent rule files", () => {
  it.each(RULE_FILES)("%s points only at paths that exist", (file) => {
    const text = readFileSync(file, "utf8").replace(BACKEND_SECTION, "");
    const missing = referencedPaths(text).filter(
      // `owner/repo` names a GitHub repository, not a path.
      (path) => !path.startsWith("AiHub-Ecosystem/") && !existsSync(path)
    );

    expect(missing).toEqual([]);
  });

  it.each(RULE_FILES)("%s names no path on one person's machine", (file) => {
    expect(readFileSync(file, "utf8").match(LOCAL_CHECKOUT) ?? []).toEqual([]);
  });
});
